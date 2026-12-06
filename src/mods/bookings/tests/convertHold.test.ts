import mongoose from 'mongoose';
import { afterEach, describe, expect, it } from 'vitest';
import { atManila, newId, useFakeClock, type FakeClock } from '../../../tests/fixtures/index.js';
import { HoldNotActiveError } from '../../holds/service/index.js';
import {
    QUANTITY,
    expectConserved,
    gaLine,
    holdOf,
    insertEventWithHeld,
    tierCounts,
    vipLine,
} from '../../holds/tests/holds.helpers.js';
import { bookingDoc, convert, counterSeq } from './bookings.helpers.js';

let clock: FakeClock | undefined;
afterEach(() => {
    clock?.restore();
    clock = undefined;
});

const bookingCount = (): Promise<number> =>
    mongoose.connection.collection('bookings').countDocuments();

describe('convertHold', () => {
    it('turns a hold into one confirmed booking with every line, snapshot and reference (rules 3)', async () => {
        clock = useFakeClock('2026-12-06T10:00');
        const { event, hold } = await insertEventWithHeld([gaLine(2), vipLine(3)]);
        const paymentId = newId();

        const booking = await convert(hold, paymentId);

        expect(booking.ref).toBe('HHB-261206-0001');
        const stored = await bookingDoc(booking.ref);
        expect(stored).toMatchObject({
            ref: 'HHB-261206-0001',
            userId: hold.userId,
            holdId: hold._id,
            paymentId,
            status: 'confirmed',
            qty: 5,
            totalCentavos: 2 * 150_000 + 3 * 450_000,
            currency: 'PHP',
            name: hold.purchaser.name,
            email: hold.purchaser.email,
            payment: { method: 'gcash', ref: 'HHP-261206-0001' },
            confirmationEmail: { status: 'queued', sentAt: null, toEmail: hold.purchaser.email },
        });
        // every line, with its type and inclusions
        expect(stored?.items).toEqual([
            { tierId: 'ga', name: 'General Admission', type: 'ga', qty: 2, unitPriceCentavos: 150_000, inclusions: [] },
            { tierId: 'vip', name: 'VIP', type: 'vip', qty: 3, unitPriceCentavos: 450_000, inclusions: ['Lounge access', 'Meet and greet'] },
        ]); // prettier-ignore
        // the full venue object is frozen into the booking
        expect(stored?.event).toMatchObject({
            id: event._id,
            title: 'Hollow Hall Live',
            acts: ['The Hollows'],
            startsAt: event.startsAt,
            doorsAt: event.gatesAt,
            venue: {
                label: 'SMDC Festival Grounds, Parañaque',
                name: 'SMDC Festival Grounds',
                address: 'Parañaque City',
                detail: 'Shuttle from the mall',
                city: 'Parañaque',
            },
        });
        // timestamps, and nothing the ERD does not have
        expect(stored?.confirmedAt).toEqual(clock.now());
        expect(stored?.createdAt).toEqual(clock.now());
        expect(stored?.updatedAt).toEqual(clock.now());
        expect(stored).not.toHaveProperty('tier');
        expect(stored).not.toHaveProperty('refVersion');
        expect(stored).not.toHaveProperty('cancelledAt');
        expect(stored).not.toHaveProperty('refund');
        expect(stored?.qrSecret).toMatch(/^[2-9A-HJKMNP-TV-Z]{6}$/);
    });

    it('does not return the private QR code', async () => {
        const { hold } = await insertEventWithHeld();
        const booking = await convert(hold);
        expect(booking).not.toHaveProperty('qrSecret');
        expect(JSON.stringify(booking)).not.toContain(
            String((await bookingDoc(booking.ref))?.qrSecret),
        );
    });

    it('marks the hold paid without endedAt, and moves the tickets from held to sold (rule 1)', async () => {
        const { event, hold } = await insertEventWithHeld([gaLine(2), vipLine(3)]);
        await expectConserved(event._id);

        await convert(hold);

        const stored = await holdOf(hold._id);
        expect(stored).toMatchObject({ status: 'paid' });
        expect(stored).not.toHaveProperty('endedAt');
        expect(await tierCounts(event._id)).toEqual({
            ga: { quantity: QUANTITY, sold: 2, remaining: QUANTITY - 2 },
            vip: { quantity: QUANTITY, sold: 3, remaining: QUANTITY - 3 },
        });
        await expectConserved(event._id);
    });

    it('keeps a 6-ticket order of three lines (GA, VIP, GA) as three lines', async () => {
        const { event, hold } = await insertEventWithHeld([gaLine(1), vipLine(2), gaLine(3)]);
        const booking = await convert(hold);

        expect(booking.qty).toBe(6);
        expect(booking.items.map((l) => [l.tierId, l.type, l.qty])).toEqual([
            ['ga', 'ga', 1],
            ['vip', 'vip', 2],
            ['ga', 'ga', 3],
        ]);
        expect((await tierCounts(event._id)).ga).toMatchObject({
            sold: 4,
            remaining: QUANTITY - 4,
        });
        expect((await tierCounts(event._id)).vip).toMatchObject({
            sold: 2,
            remaining: QUANTITY - 2,
        });
    });

    it('keeps its items, total, event and prices when an admin edits the event later', async () => {
        const { event, hold } = await insertEventWithHeld([gaLine(2), vipLine(1)]);
        const booking = await convert(hold);
        const before = await bookingDoc(booking.ref);

        await mongoose.connection.collection('events').updateOne(
            { _id: event._id },
            {
                $set: {
                    title: 'Renamed Show',
                    'venue.label': 'Elsewhere',
                    'venue.city': 'Makati',
                    'tiers.0.priceCentavos': 999_900,
                    'tiers.0.name': 'Renamed tier',
                    'tiers.1.priceCentavos': 111_100,
                },
            },
        );

        const after = await bookingDoc(booking.ref);
        expect(after?.items).toEqual(before?.items);
        expect(after?.totalCentavos).toBe(before?.totalCentavos);
        expect(after?.event).toEqual(before?.event);
        expect((after?.event as { title: string }).title).toBe('Hollow Hall Live');
    });

    it.each(['expired', 'released', 'paid'] as const)(
        'refuses a %s hold: no booking, no reference used, stock unchanged (rule 4)',
        async (status) => {
            const { event, hold } = await insertEventWithHeld([gaLine(2)], { status });
            const before = await tierCounts(event._id);

            const failure = await convert(hold).catch((err: unknown) => err);

            expect(failure).toBeInstanceOf(HoldNotActiveError);
            expect(failure).toMatchObject({ status: 409, code: 'HOLD_NOT_ACTIVE' });
            expect(await bookingCount()).toBe(0);
            expect(await mongoose.connection.collection('counters').countDocuments()).toBe(0);
            expect(await tierCounts(event._id)).toEqual(before);
            expect(await holdOf(hold._id)).toMatchObject({ status });
        },
    );

    it('makes exactly one booking when two payments convert the same hold at once (rule 3)', async () => {
        clock = useFakeClock(atManila('2026-12-06T10:00'));
        const { event, hold } = await insertEventWithHeld([gaLine(2), vipLine(1)]);

        const results = await Promise.allSettled([convert(hold), convert(hold), convert(hold)]);

        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        for (const lost of results.filter((r) => r.status === 'rejected')) {
            expect((lost as PromiseRejectedResult).reason).toBeInstanceOf(HoldNotActiveError);
        }
        expect(await bookingCount()).toBe(1);
        expect(await holdOf(hold._id)).toMatchObject({ status: 'paid' });
        // sold once, and the losers gave their reference numbers back
        expect(await tierCounts(event._id)).toMatchObject({
            ga: { sold: 2, remaining: QUANTITY - 2 },
            vip: { sold: 1, remaining: QUANTITY - 1 },
        });
        expect(await counterSeq('HHB-261206')).toBe(1);
        await expectConserved(event._id);
    });

    it('gives competing holds different, contiguous references', async () => {
        clock = useFakeClock(atManila('2026-12-06T10:00'));
        const fixtures = await Promise.all(
            Array.from({ length: 8 }, () => insertEventWithHeld([gaLine(1)])),
        );

        const bookings = await Promise.all(fixtures.map(({ hold }) => convert(hold)));

        const numbers = bookings.map((b) => Number(b.ref.split('-')[2])).sort((a, b) => a - b);
        expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    });

    it('aborts when a tier cannot be sold on a booking (no half write)', async () => {
        const { event, hold } = await insertEventWithHeld([gaLine(2)]);
        await mongoose.connection
            .collection('events')
            .updateOne({ _id: event._id }, { $set: { 'tiers.0.type': 'enquire' } });

        await expect(convert(hold)).rejects.toThrow(/cannot be sold on a booking/);

        expect(await bookingCount()).toBe(0);
        expect(await holdOf(hold._id)).toMatchObject({ status: 'active' });
        expect((await tierCounts(event._id)).ga).toMatchObject({ sold: 0 });
        expect(await mongoose.connection.collection('counters').countDocuments()).toBe(0);
    });
});
