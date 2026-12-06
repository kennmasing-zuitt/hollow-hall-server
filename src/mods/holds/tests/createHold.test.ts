import { afterEach, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { buildTier, useFakeClock, type FakeClock } from '../../../tests/fixtures/index.js';
import { insertEvent } from '../../../tests/fixtures/index.js';
import { skyboxTier } from '../../enquiries/tests/enquiries.helpers.js';
import {
    createdHold,
    expectConserved,
    holdBuyer,
    holdCount,
    holdOfBody,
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
const msUntil = (hold: { expiresAt: string }): number =>
    new Date(hold.expiresAt).getTime() - Date.now();

describe('POST /holds', () => {
    it('answers 201 { hold } for the single-tier form and takes the tickets', async () => {
        const event = await insertHoldEvent();
        const { client, userId } = await holdBuyer({ firstName: 'Ana', lastName: 'Reyes' });

        const res = await postHold(client, single(event, 'ga', 2)).expect(201);
        const hold = holdOfBody(res);

        expect(Object.keys(res.body as object)).toEqual(['hold']);
        expect(hold).toMatchObject({
            eventId: String(event._id),
            status: 'active',
            holdMinutes: 20,
            qty: 2,
            total: 3000,
            tierId: 'ga',
            tier: { id: 'ga', name: 'General Admission', type: 'ga', vip: false },
            purchaser: { name: 'Ana Reyes' },
            items: [{ tierId: 'ga', name: 'General Admission', qty: 2, unitPrice: 1500 }],
        });
        expect(hold.event).toMatchObject({
            id: String(event._id),
            acts: ['The Hollows'],
            title: 'Hollow Hall Live',
        });
        expect((hold.event as { tiers: { id: string; remaining: number }[] }).tiers).toEqual(
            expect.arrayContaining([expect.objectContaining({ id: 'ga', remaining: 98 })]),
        );
        expect(JSON.stringify(res.body)).not.toMatch(/userId|idempotencyKey|totalCentavos/);
        expect((await storedHold(hold.id))?.userId).toEqual(new mongoose.Types.ObjectId(userId));
        expect(await remaining(event._id, 'ga')).toBe(98);
        await expectConserved(event._id);
    });

    it('accepts the lines form and adds a repeated tier together (GA 2 + VIP 1 + GA 1)', async () => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();

        const hold = await createdHold(
            client,
            withLines(event, [
                { tierId: 'ga', qty: 2 },
                { tierId: 'vip', qty: 1 },
                { tierId: 'ga', qty: 1 },
            ]),
        );

        expect(hold.items).toMatchObject([
            { tierId: 'ga', qty: 3 },
            { tierId: 'vip', qty: 1 },
        ]);
        expect(hold).toMatchObject({ qty: 4, total: 9000, holdMinutes: 30 });
        expect(await remaining(event._id, 'ga')).toBe(97);
        expect(await remaining(event._id, 'vip')).toBe(49);
        await expectConserved(event._id);
    });

    it('drops a line of 0 as the mock does', async () => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();
        const hold = await createdHold(
            client,
            withLines(event, [
                { tierId: 'ga', qty: 2 },
                { tierId: 'vip', qty: 0 },
            ]),
        );
        expect(hold.items).toHaveLength(1);
        expect(await remaining(event._id, 'vip')).toBe(50);
    });

    it('prices from the event in the database and ignores a price, total or owner in the body', async () => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();
        const hold = await createdHold(client, {
            ...single(event, 'ga', 1),
            price: 1,
            unitPriceCentavos: 1,
            total: 1,
            userId: '65f0000000000000000000aa',
            lines: undefined,
        });
        expect(hold).toMatchObject({ total: 1500, items: [{ unitPrice: 1500 }] });
        expect((await storedHold(hold.id))?.totalCentavos).toBe(150_000);
    });

    it('sets the deadline from the tier type: GA 20, VIP 30, mixed the longest', async () => {
        clock = useFakeClock();
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();

        const ga = await createdHold(client, single(event, 'ga', 1));
        const vip = await createdHold(client, single(event, 'vip', 1));
        const mixed = await createdHold(
            client,
            withLines(event, [
                { tierId: 'ga', qty: 1 },
                { tierId: 'vip', qty: 1 },
            ]),
        );

        expect([ga, vip, mixed].map((h) => h.holdMinutes)).toEqual([20, 30, 30]);
        expect(msUntil(ga)).toBe(20 * MIN);
        expect(msUntil(vip)).toBe(30 * MIN);
        expect(msUntil(mixed)).toBe(30 * MIN);
        expect(ga.serverNow).toBe(new Date().toISOString());
    });

    it('stores the purchaser from the signed-in user, not from the body', async () => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer({
            firstName: 'Ana',
            lastName: 'Reyes',
            email: 'ana@example.com',
        });
        const hold = await createdHold(client, {
            ...single(event, 'ga', 1),
            purchaser: { name: 'Mallory', email: 'mallory@example.com' },
        });
        expect(hold.purchaser).toMatchObject({ name: 'Ana Reyes', email: 'ana@example.com' });
    });

    it.each([
        ['a bad id', 'not-an-id'],
        ['a missing event', '65f0000000000000000000ff'],
    ])('answers 404 for %s and changes nothing', async (_name, eventId) => {
        const { client } = await holdBuyer();
        const res = await postHold(client, { eventId, tierId: 'ga', qty: 1 }).expect(404);
        expect(res.body).toEqual({ message: 'Event not found.' });
        expect(await holdCount()).toBe(0);
    });

    it('answers 404 for a draft event', async () => {
        const event = await insertHoldEvent({ status: 'draft' });
        const { client } = await holdBuyer();
        await postHold(client, single(event, 'ga', 1)).expect(404);
        expect(await remaining(event._id, 'ga')).toBe(100);
    });

    it('holds tickets of an unlisted event (the direct link works)', async () => {
        const event = await insertHoldEvent({ visibility: 'unlisted' });
        const { client } = await holdBuyer();
        await postHold(client, single(event, 'ga', 1)).expect(201);
    });

    const DAY = 24 * 60 * 60_000;
    const unavailable: [string, () => Promise<{ id: string; body: object }>][] = [
        [
            'an enquiry tier',
            async () => {
                const e = await insertEvent({ tiers: [buildTier(), skyboxTier()] });
                return { id: 'skybox', body: single(e, 'skybox', 1) };
            },
        ],
        [
            'a cancelled event',
            async () => {
                const e = await insertHoldEvent({ status: 'cancelled' });
                return { id: 'ga', body: single(e, 'ga', 1) };
            },
        ],
        [
            'an event that has started',
            async () => {
                const e = await insertHoldEvent({ startsAt: new Date(Date.now() - 60 * MIN) });
                return { id: 'ga', body: single(e, 'ga', 1) };
            },
        ],
        [
            'a tier whose sales have not opened',
            async () => {
                const e = await insertHoldEvent({
                    tiers: [buildTier({ salesStartAt: new Date(Date.now() + DAY) })],
                });
                return { id: 'ga', body: single(e, 'ga', 1) };
            },
        ],
        [
            'a tier whose sales have ended',
            async () => {
                const e = await insertHoldEvent({
                    tiers: [buildTier({ salesEndAt: new Date(Date.now() - MIN) })],
                });
                return { id: 'ga', body: single(e, 'ga', 1) };
            },
        ],
        [
            'a sold out tier',
            async () => {
                const e = await insertHoldEvent({
                    tiers: [buildTier({ quantity: 5, sold: 5 })],
                });
                return { id: 'ga', body: single(e, 'ga', 1) };
            },
        ],
        [
            'an unknown tier',
            async () => {
                const e = await insertHoldEvent();
                return { id: 'nope', body: single(e, 'nope', 1) };
            },
        ],
    ];
    it.each(unavailable)('answers 409 for %s and changes nothing', async (_name, build) => {
        const { body } = await build();
        const { client } = await holdBuyer();
        const res = await postHold(client, body).expect(409);
        expect(res.body).toEqual({ message: 'Those tickets are not available any more.' });
        expect(await holdCount()).toBe(0);
    });

    it('answers 422 when more is asked than what is left, with errors.qty, and changes nothing', async () => {
        const event = await insertHoldEvent({ tiers: [buildTier({ quantity: 3 })] });
        const { client } = await holdBuyer();
        const res = await postHold(client, single(event, 'ga', 4)).expect(422);
        expect(res.body).toEqual({
            message: 'Choose between 1 and 3 tickets.',
            errors: { qty: 'Choose between 1 and 3 tickets.' },
        });
        expect(await remaining(event._id, 'ga')).toBe(3);
        expect(await holdCount()).toBe(0);
    });

    it('rolls the stock back when a later line is short (all or nothing)', async () => {
        const event = await insertHoldEvent({
            tiers: [buildTier(), vipTier({ quantity: 1, remaining: 1 })],
        });
        const { client } = await holdBuyer();
        await postHold(
            client,
            withLines(event, [
                { tierId: 'ga', qty: 2 },
                { tierId: 'vip', qty: 2 },
            ]),
        ).expect(422);
        expect(await remaining(event._id, 'ga')).toBe(100);
        expect(await remaining(event._id, 'vip')).toBe(1);
    });

    it('does not hold a tier that has no price (no free tickets)', async () => {
        const event = await insertHoldEvent();
        await mongoose.connection
            .collection('events')
            .updateOne({ _id: event._id }, { $set: { 'tiers.0.priceCentavos': 0 } });
        const { client } = await holdBuyer();
        await postHold(client, single(event, 'ga', 1)).expect(409);
        expect(await holdCount()).toBe(0);
    });
});
