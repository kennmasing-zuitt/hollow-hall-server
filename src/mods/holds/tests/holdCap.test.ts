import { afterEach, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { withTransaction } from '../../../core/db/withTransaction.js';
import {
    buildEvent,
    buildTier,
    useFakeClock,
    type FakeClock,
} from '../../../tests/fixtures/index.js';
import { newId } from '../../../tests/fixtures/index.js';
import { bookingDoc, payment } from '../../bookings/tests/bookings.helpers.js';
import { bookingsService } from '../../bookings/service/index.js';
import { holdsService } from '../service/index.js';
import { cappedExpiry, holdCapFor } from '../service/holdCap.js';
import { HOLDS_URLS } from '../rest/v1/paths.js';
import {
    createdHold,
    expectConserved,
    holdBuyer,
    holdCount,
    insertHoldEvent,
    postHold,
    remaining,
    single,
    storedHold,
    vipTier,
    withLines,
} from './holdRoutes.helpers.js';

let clock: FakeClock | undefined;
afterEach(() => {
    clock?.restore();
    clock = undefined;
});

const MIN = 60_000;
const HOUR = 60 * MIN;
const at = (minutes: number): Date => new Date(Date.now() + minutes * MIN);
const lines = (...pairs: [string, number][]) => ({
    lines: pairs.map(([tierId, qty]) => ({ tierId, qty })),
});
const expiresOf = async (id: string): Promise<number> =>
    ((await storedHold(id))?.expiresAt as Date).getTime();

// An on-sale event whose tiers and start time are set by the test
async function insertCapEvent(
    startsInMinutes: number,
    tiers: ReturnType<typeof buildTier>[],
): Promise<ReturnType<typeof buildEvent>> {
    const event = buildEvent({ startsAt: at(startsInMinutes), tiers });
    await mongoose.connection.collection('events').insertOne({ ...event });
    return event;
}

describe('holdCapFor (EBS-105)', () => {
    const start = new Date('2026-12-20T12:00:00Z');
    const close = new Date('2026-12-20T10:00:00Z');
    const event = {
        startsAt: start,
        tiers: [buildTier({ id: 'ga', salesEndAt: close }), vipTier({ remaining: 50 })],
    };

    it('is the sales close of the tier, the event start for a tier without one, and the earliest of both', () => {
        expect(holdCapFor(event, ['ga'])).toEqual(close);
        expect(holdCapFor(event, ['vip'])).toEqual(start);
        expect(holdCapFor(event, ['ga', 'vip'])).toEqual(close);
    });

    it('ignores an unknown tier and falls back to the event start', () => {
        expect(holdCapFor(event, ['nope'])).toEqual(start);
        expect(holdCapFor(event, [])).toEqual(start);
    });

    it('cuts a wanted deadline at the cap and never extends one', () => {
        expect(cappedExpiry(new Date(close.getTime() + MIN), close)).toEqual(close);
        const early = new Date(close.getTime() - MIN);
        expect(cappedExpiry(early, close)).toEqual(early);
    });
});

describe('POST /holds: the deadline is capped (EBS-105)', () => {
    it('ends at the tier sales close when that is before now + 20 minutes', async () => {
        clock = useFakeClock();
        const closes = at(5);
        const event = await insertCapEvent(2 * 60, [buildTier({ salesEndAt: closes })]);
        const { client } = await holdBuyer();

        const hold = await createdHold(client, single(event, 'ga', 2));

        expect(new Date(hold.expiresAt)).toEqual(closes);
        expect(await expiresOf(hold.id)).toBe(closes.getTime());
        expect(hold.holdMinutes).toBe(20);
    });

    it('ends at the event start when the tier has no sales close', async () => {
        clock = useFakeClock();
        const event = await insertCapEvent(10, [buildTier()]);
        const { client } = await holdBuyer();

        const hold = await createdHold(client, single(event, 'ga', 1));

        expect(new Date(hold.expiresAt)).toEqual(event.startsAt);
    });

    it('uses the earliest cap of a mixed order: GA closing in 8 minutes, VIP with none', async () => {
        clock = useFakeClock();
        const event = await insertCapEvent(2 * 60, [buildTier({ salesEndAt: at(8) }), vipTier()]);
        const { client } = await holdBuyer();

        const hold = await createdHold(
            client,
            withLines(event, [
                { tierId: 'ga', qty: 1 },
                { tierId: 'vip', qty: 1 },
            ]),
        );

        expect(await expiresOf(hold.id)).toBe(at(8).getTime());
    });

    it('keeps the plain 20 and 30 minutes when the cap is far away', async () => {
        clock = useFakeClock();
        const event = await insertCapEvent(3 * 24 * 60, [
            buildTier({ salesEndAt: at(2 * 24 * 60) }),
            vipTier(),
        ]);
        const { client } = await holdBuyer();

        const ga = await createdHold(client, single(event, 'ga', 1));
        const vip = await createdHold(client, single(event, 'vip', 1));

        expect(await expiresOf(ga.id)).toBe(at(20).getTime());
        expect(await expiresOf(vip.id)).toBe(at(30).getTime());
    });

    it('answers 409 after the sales close, takes no stock and saves no hold', async () => {
        clock = useFakeClock();
        const event = await insertCapEvent(2 * 60, [buildTier({ salesEndAt: at(5) })]);
        const { client } = await holdBuyer();
        clock.advance(5);

        await postHold(client, single(event, 'ga', 1)).expect(409);

        expect(await remaining(event._id, 'ga')).toBe(100);
        expect(await holdCount()).toBe(0);
    });

    it('gives the last ticket of a tier closing soon to exactly one of 5 parallel POSTs, stock never below 0', async () => {
        const event = await insertCapEvent(2 * 60, [
            buildTier({ id: 'last', quantity: 1, salesEndAt: at(3) }),
        ]);
        const buyers = await Promise.all([1, 2, 3, 4, 5].map(() => holdBuyer()));

        const results = await Promise.all(
            buyers.map(({ client }) => postHold(client, single(event, 'last', 1))),
        );

        expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
        expect(await remaining(event._id, 'last')).toBe(0);
        await expectConserved(event._id);
    });
});

describe('PUT /holds/:id: the deadline never grows and follows the live cap (EBS-105)', () => {
    it('lowers expiresAt when a tier with an earlier close is added', async () => {
        clock = useFakeClock();
        const event = await insertCapEvent(2 * 60, [buildTier(), vipTier({ salesEndAt: at(8) })]);
        const { client } = await holdBuyer();
        const made = await createdHold(client, single(event, 'ga', 1));
        expect(await expiresOf(made.id)).toBe(at(20).getTime());

        const res = await client
            .put(HOLDS_URLS.byId(made.id))
            .send(lines(['ga', 1], ['vip', 1]))
            .expect(200);

        expect(await expiresOf(made.id)).toBe(at(8).getTime());
        expect(new Date((res.body as { hold: { expiresAt: string } }).hold.expiresAt)).toEqual(
            at(8),
        );
        await expectConserved(event._id);
    });

    it('never raises expiresAt, even when the admin moved the close later', async () => {
        clock = useFakeClock();
        const event = await insertCapEvent(2 * 60, [buildTier({ salesEndAt: at(5) })]);
        const { client } = await holdBuyer();
        const made = await createdHold(client, single(event, 'ga', 1));
        await mongoose.connection
            .collection('events')
            .updateOne({ _id: event._id }, { $unset: { 'tiers.0.salesEndAt': '' } });

        await client
            .put(HOLDS_URLS.byId(made.id))
            .send(lines(['ga', 2]))
            .expect(200);

        expect(await expiresOf(made.id)).toBe(at(5).getTime());
    });

    it('answers 410 after the live cap and leaves stock and the hold as they were', async () => {
        clock = useFakeClock();
        const event = await insertCapEvent(2 * 60, [buildTier()]);
        const { client } = await holdBuyer();
        const made = await createdHold(client, single(event, 'ga', 2));
        const before = await storedHold(made.id);
        // The admin moves the sales close to 3 minutes from now: the live cap is earlier than
        // the stored deadline (20 minutes)
        await mongoose.connection
            .collection('events')
            .updateOne({ _id: event._id }, { $set: { 'tiers.0.salesEndAt': at(3) } });
        clock.advance(3);

        await client
            .put(HOLDS_URLS.byId(made.id))
            .send(lines(['ga', 3]))
            .expect(410);

        expect(await remaining(event._id, 'ga')).toBe(98);
        expect(await storedHold(made.id)).toEqual(before);
        await expectConserved(event._id);
    });
});

describe('a capped hold ends cleanly (statechart rules 1, 4 and 6)', () => {
    it('expires at its cap and returns the stock exactly once, also when the scan runs twice', async () => {
        clock = useFakeClock();
        const event = await insertCapEvent(2 * 60, [buildTier({ salesEndAt: at(5) })]);
        const { client } = await holdBuyer();
        const made = await createdHold(client, single(event, 'ga', 3));
        expect(await remaining(event._id, 'ga')).toBe(97);
        clock.advance(5);

        const first = await holdsService.expireOverdue({ now: clock.now() });
        const second = await holdsService.expireOverdue({ now: clock.now() });

        expect(first.expired).toBe(1);
        expect(second.expired).toBe(0);
        expect(await remaining(event._id, 'ga')).toBe(100);
        expect((await storedHold(made.id))?.status).toBe('expired');
        await expectConserved(event._id);
    });

    it('records a refund intent, not a booking, for a provider success after the capped hold expired', async () => {
        clock = useFakeClock();
        const event = await insertCapEvent(2 * 60, [buildTier({ salesEndAt: at(5) })]);
        const { client } = await holdBuyer();
        const made = await createdHold(client, single(event, 'ga', 2));
        clock.advance(5);
        await holdsService.expireOverdue({ now: clock.now() });
        const holdId = new mongoose.Types.ObjectId(made.id);

        const booking = await withTransaction((session) =>
            bookingsService.recordLatePayment(
                { holdId, paymentId: newId(), payment: payment(), amountCentavos: 300_000 },
                session,
            ),
        );

        expect(await bookingDoc(booking.ref)).toMatchObject({
            status: 'failed',
            refund: { status: 'pending', reason: 'late_payment', amountCentavos: 300_000 },
        });
        expect((await bookingDoc(booking.ref))?.qrSecret).toBeUndefined();
        expect(await remaining(event._id, 'ga')).toBe(100);
    });
});
