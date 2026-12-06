import mongoose from 'mongoose';
import { afterEach, describe, expect, it } from 'vitest';
import {
    atManila,
    buildBooking,
    buildEnquiry,
    buildEvent,
    buildHold,
    buildPayment,
    buildPaidBooking,
    buildRefund,
    buildTier,
    buildUser,
    insertBooking,
    insertEnquiry,
    insertEvent,
    insertHold,
    insertPayment,
    insertUser,
    manilaYYMMDD,
    seedPaidBooking,
    useFakeClock,
    type FakeClock,
} from './index.js';

const db = () => mongoose.connection;
let clock: FakeClock | undefined;
afterEach(() => {
    clock?.restore();
    clock = undefined;
});

describe('clock', () => {
    it('turns a Manila wall-clock time into a UTC instant', () => {
        expect(atManila('2026-12-06T10:00').toISOString()).toBe('2026-12-06T02:00:00.000Z');
        expect(() => atManila('06/12/2026')).toThrow();
    });

    it('freezes Date and moves it forward', () => {
        clock = useFakeClock('2026-12-06T10:00');
        expect(new Date().toISOString()).toBe('2026-12-06T02:00:00.000Z');

        clock.advance(30);

        expect(new Date().toISOString()).toBe('2026-12-06T02:30:00.000Z');
    });

    it('uses the Manila day: 23:30 UTC is already the next day in Manila', () => {
        expect(manilaYYMMDD(new Date('2026-12-06T15:59:00Z'))).toBe('261206');
        expect(manilaYYMMDD(new Date('2026-12-06T16:00:00Z'))).toBe('261207');
        clock = useFakeClock(new Date('2026-12-06T23:30:00Z'));

        expect(buildBooking().ref).toMatch(/^HHB-261207-\d{4}$/);
        expect(buildPayment().ref).toMatch(/^HHP-261207-\d{4}$/);
        expect(buildEnquiry().ref).toMatch(/^HHE-261207-\d{4}$/);
    });
});

describe('builders give the ERD v7 storage shape', () => {
    it('user: first and last name, hash, +639 mobile, address.city, no stored name', () => {
        const user = buildUser();

        expect(user).toMatchObject({ firstName: 'Ana', lastName: 'Reyes', role: 'customer' });
        expect(user.mobile).toMatch(/^\+639\d{9}$/);
        expect(user.address).toEqual({ city: 'Makati' });
        expect(user.passwordHash).toMatch(/^\$2b\$/);
        expect(user).not.toHaveProperty('name');
        expect(user).not.toHaveProperty('password');
        expect(buildUser().email).not.toBe(user.email);
    });

    it('event: embedded venue object, integer centavos, 1-5 tiers, stock adds up', () => {
        const event = buildEvent();
        const [tier] = event.tiers;

        expect(Object.keys(event.venue).sort()).toEqual(
            ['address', 'city', 'detail', 'label', 'name'].sort(),
        );
        expect(event).not.toHaveProperty('venueName');
        expect(Number.isInteger(tier?.priceCentavos)).toBe(true);
        expect(tier?.priceCentavos).toBeGreaterThan(0);
        expect(event.tiers.length).toBeGreaterThanOrEqual(1);
        expect(event.tiers.length).toBeLessThanOrEqual(5);
        expect((tier?.remaining ?? 0) + (tier?.sold ?? 0)).toBe(tier?.quantity);
        expect(event.gatesAt.getTime()).toBeLessThan(event.startsAt.getTime());
    });

    it('tier: refuses stock and prices the API could never store', () => {
        expect(() => buildTier({ remaining: -1 })).toThrow(/below 0/);
        expect(() => buildTier({ quantity: 10, remaining: 11 })).toThrow(/above quantity/);
        expect(() => buildTier({ quantity: 10, sold: 6, remaining: 5 })).toThrow(/above quantity/);
        expect(() => buildTier({ quantity: 100_001 })).toThrow(/1 to 100000/);
        expect(() => buildTier({ quantity: 0 })).toThrow(/1 to 100000/);
        expect(() => buildTier({ priceCentavos: 0 })).toThrow(/above 0/); // no free events
        expect(() => buildTier({ priceCentavos: 1500.5 })).toThrow(/whole number of centavos/);
    });

    it('hold: 1 to 6 tickets in total across lines, whole centavos, endedAt when ended', () => {
        const line = (qty: number, tierId = 'ga') => ({
            tierId,
            name: tierId,
            qty,
            unitPriceCentavos: 100_000,
            inclusions: [],
        });

        const hold = buildHold({ items: [line(2), line(4, 'vip')] });
        expect(hold.qty).toBe(6);
        expect(hold.totalCentavos).toBe(600_000);
        expect(Number.isInteger(hold.totalCentavos)).toBe(true);
        expect(() => buildHold({ items: [line(4), line(3, 'vip')] })).toThrow(/1 to 6/);
        expect(() => buildHold({ items: [] })).toThrow(/1 to 6/);
        expect(() => buildHold({ items: [line(0)] })).toThrow(/at least 1/);
        expect(() => buildHold({ items: [{ ...line(1), unitPriceCentavos: 1.5 }] })).toThrow(
            /whole centavos/,
        );

        expect(buildHold({ status: 'expired' }).endedAt).toBeInstanceOf(Date);
        expect(buildHold({ status: 'released' }).endedAt).toBeInstanceOf(Date);
        expect(buildHold({ status: 'active' }).endedAt).toBeUndefined();
        expect(buildHold({ status: 'paid' }).endedAt).toBeUndefined();
    });

    it('payment: whole centavos above 0, verified when it succeeded', () => {
        expect(buildPayment().status).toBe('processing');
        expect(buildPayment().verifiedAt).toBeUndefined();
        expect(buildPayment({ status: 'succeeded' }).verifiedAt).toBeInstanceOf(Date);
        expect(() => buildPayment({ amountCentavos: 0 })).toThrow();
        expect(() => buildPayment({ amountCentavos: 10.5 })).toThrow();
    });

    it('booking: ref, lines, frozen venue object, private qrSecret, no stored tier alias', () => {
        const booking = buildBooking();

        expect(booking.ref).toMatch(/^HHB-\d{6}-\d{4,}$/);
        expect(booking.payment.ref).toMatch(/^HHP-\d{6}-\d{4,}$/);
        expect(booking.event.venue).toMatchObject({ label: expect.any(String), city: 'Parañaque' });
        expect(booking.items[0]).toMatchObject({ type: 'ga', unitPriceCentavos: 150_000 });
        expect(booking.qrSecret).toHaveLength(6);
        expect(booking).not.toHaveProperty('tier');
        expect(booking).not.toHaveProperty('qrCode'); // computed by the API, never stored
        expect(() => buildBooking({ qrSecret: 'K7M2Q0' })).toThrow(/Crockford/);
        expect(() => buildBooking({ qrSecret: 'K7M2' })).toThrow(/Crockford/);
        expect(() => buildBooking({ qty: 7 })).toThrow();
    });

    it('enquiry: HHE ref, +639 mobile, empty replies', () => {
        const enquiry = buildEnquiry();

        expect(enquiry.ref).toMatch(/^HHE-\d{6}-\d{4,}$/);
        expect(enquiry.mobile).toMatch(/^\+639\d{9}$/);
        expect(enquiry).toMatchObject({ status: 'new', replies: [] });
    });

    it('refs are unique within a run', () => {
        const refs = new Set(Array.from({ length: 50 }, () => buildBooking().ref));
        expect(refs.size).toBe(50);
    });

    it('refund: needs a payment that succeeded, and refunds all of it', () => {
        expect(() => buildRefund(buildPayment({ status: 'processing' }))).toThrow(/succeeded/);
        expect(() => buildRefund(buildPayment({ status: 'failed' }))).toThrow(/succeeded/);

        const payment = buildPayment({ status: 'succeeded', amountCentavos: 300_000 });
        const refund = buildRefund(payment);

        expect(refund).toMatchObject({
            status: 'pending',
            amountCentavos: 300_000,
            paymentId: payment._id,
            attempts: 0,
        });
    });
});

describe('insert helpers write the ERD collections and read back', () => {
    it('writes each document to its own collection', async () => {
        const user = await insertUser();
        const event = await insertEvent();
        const hold = await insertHold({ userId: user._id, eventId: event._id });
        const payment = await insertPayment({ holdId: hold._id, userId: user._id });
        const booking = await insertBooking({ userId: user._id, holdId: hold._id });
        const enquiry = await insertEnquiry({ userId: user._id, eventId: event._id });

        const names = [
            ['users', user],
            ['events', event],
            ['holds', hold],
            ['payments', payment],
            ['bookings', booking],
            ['enquiries', enquiry],
        ] as const;
        for (const [collection, doc] of names) {
            const stored = await db().collection(collection).findOne({ _id: doc._id });
            expect(stored, collection).toEqual(doc);
        }
    });
});

describe('seedPaidBooking keeps the statechart rules', () => {
    it('rule 1: remaining + held + sold = quantity, with nothing held after payment', async () => {
        const { event, hold } = await seedPaidBooking({ qty: 3, tierQuantity: 50 });

        const stored = await db().collection('events').findOne({ _id: event._id });
        const tier = stored?.tiers[0];
        const activeHeld = await db()
            .collection('holds')
            .aggregate([
                { $match: { eventId: event._id, status: 'active' } },
                { $group: { _id: null, qty: { $sum: '$qty' } } },
            ])
            .toArray();
        const held = activeHeld[0]?.qty ?? 0;

        expect(held).toBe(0); // the hold is paid, so it holds no stock
        expect(hold.status).toBe('paid');
        expect(tier.sold).toBe(3);
        expect(tier.remaining + held + tier.sold).toBe(tier.quantity);
        expect(tier.remaining).toBeGreaterThanOrEqual(0);
    });

    it('rule 3: a paid hold has exactly one booking, linked both ways', async () => {
        const { hold, payment, booking } = await seedPaidBooking();

        const bookings = await db().collection('bookings').find({ holdId: hold._id }).toArray();
        expect(bookings).toHaveLength(1);
        expect(bookings[0]?.status).toBe('confirmed');
        expect(bookings[0]?.paymentId).toEqual(payment._id);
        expect(payment.bookingRef).toBe(booking.ref);
        expect(hold.status).toBe('paid');
    });

    it('money agrees: payment, hold and booking carry the same whole centavos', () => {
        const { hold, payment, booking } = buildPaidBooking({ qty: 4 });

        expect(payment.status).toBe('succeeded');
        expect(payment.amountCentavos).toBe(hold.totalCentavos);
        expect(booking.totalCentavos).toBe(hold.totalCentavos);
        expect(booking.qty).toBe(hold.qty);
        expect(booking.payment.ref).toBe(payment.ref);
    });

    it('rule 5: a cancelled booking carries a refund for the succeeded payment', () => {
        const { payment, booking } = buildPaidBooking({ cancelled: true });

        expect(booking.status).toBe('cancelled');
        expect(booking.refund?.paymentId).toEqual(payment._id);
        expect(booking.refund?.amountCentavos).toBe(payment.amountCentavos);
    });

    it('refuses an order of more than 6 tickets', () => {
        expect(() => buildPaidBooking({ qty: 7 })).toThrow(/1 to 6/);
    });
});
