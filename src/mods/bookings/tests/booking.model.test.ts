import mongoose from 'mongoose';
import { afterEach, describe, expect, it } from 'vitest';
import {
    buildBooking,
    buildPayment,
    buildRefund,
    useFakeClock,
    type BookingDoc,
    type FakeClock,
} from '../../../tests/fixtures/index.js';
import { BookingModel } from '../db/booking.model.js';
import { gaLine, vipLine } from '../../holds/tests/holds.helpers.js';

// Overrides are applied after buildBooking's own checks, so a broken booking can be built on purpose
const build = (overrides: Partial<BookingDoc> = {}) =>
    new BookingModel({ ...buildBooking(), ...overrides });

const invalidPaths = async (doc: InstanceType<typeof BookingModel>): Promise<string[]> => {
    try {
        await doc.validate();
        return [];
    } catch (err) {
        return Object.keys((err as mongoose.Error.ValidationError).errors);
    }
};

let clock: FakeClock | undefined;
afterEach(() => {
    clock?.restore();
    clock = undefined;
});

const line = (l: ReturnType<typeof gaLine>, type: 'ga' | 'vip') => ({ ...l, type });

describe('booking model', () => {
    it('saves a valid booking into `bookings` with timestamps and no tier, refVersion or version key', async () => {
        const doc = build();
        await doc.save();

        const stored = await mongoose.connection.collection('bookings').findOne({ _id: doc._id });
        expect(stored).toMatchObject({
            status: 'confirmed',
            qty: 2,
            totalCentavos: 300_000,
            confirmationEmail: { status: 'sent' },
        });
        expect(stored?.createdAt).toBeInstanceOf(Date);
        expect(stored?.updatedAt).toBeInstanceOf(Date);
        for (const field of ['tier', 'refVersion', '__v']) expect(stored).not.toHaveProperty(field);
        expect(BookingModel.schema.path('tier')).toBeUndefined();
        expect(BookingModel.schema.path('refVersion')).toBeUndefined();
    });

    it.each([
        ['an unknown booking status', { status: 'paid' as never }, 'status'],
        [
            'an unknown line type',
            { items: [{ ...line(gaLine(2), 'ga'), type: 'enquire' as never }] },
            'items.0.type',
        ],
        ['a missing line type', { items: [gaLine(2) as never] }, 'items.0.type'],
        ['0 tickets', { items: [line(gaLine(0), 'ga')], qty: 0, totalCentavos: 0 }, 'qty'],
        [
            '7 tickets in one line',
            { items: [line(gaLine(7), 'ga')], qty: 7, totalCentavos: 1_050_000 },
            'qty',
        ],
        [
            '7 tickets across two lines',
            {
                items: [line(gaLine(4), 'ga'), line(vipLine(3), 'vip')],
                qty: 7,
                totalCentavos: 1_950_000,
            },
            'qty',
        ],
        ['a qty that is not the sum of the lines', { qty: 3 }, 'qty'],
        ['a total that is not the sum of the lines', { totalCentavos: 1 }, 'totalCentavos'],
        ['a fractional centavo total', { totalCentavos: 300_000.5 }, 'totalCentavos'],
        ['a bad reference', { ref: 'HB-260418-0731' }, 'ref'],
        [
            'a bad payment method',
            { payment: { ...buildBooking().payment, method: 'cash' as never } },
            'payment.method',
        ],
        [
            'a bad e-mail status',
            { confirmationEmail: { status: 'delivered' as never, toEmail: 'a@b.ph' } },
            'confirmationEmail.status',
        ],
        ['a missing qrSecret on a confirmed booking', { qrSecret: undefined as never }, 'qrSecret'],
        ['a qrSecret with a character a person misreads', { qrSecret: 'K0M2QX' }, 'qrSecret'],
        ['a qrSecret of 5 characters', { qrSecret: 'K7M2Q' }, 'qrSecret'],
    ])('rejects %s', async (_label, overrides, path) => {
        expect(await invalidPaths(build(overrides as Partial<BookingDoc>))).toContain(path);
    });

    it('accepts every booking and refund status of the vocabulary', async () => {
        for (const status of ['pending', 'confirmed', 'failed', 'cancelled'] as const) {
            expect(await invalidPaths(build({ status }))).toEqual([]);
        }
        const payment = buildPayment({ status: 'succeeded' });
        for (const status of ['pending', 'refunded', 'failed'] as const) {
            const refund = buildRefund(payment, { status });
            expect(await invalidPaths(build({ status: 'cancelled', refund }))).toEqual([]);
        }
        expect(
            await invalidPaths(
                build({ refund: { ...buildRefund(payment), status: 'done' as never } }),
            ),
        ).toContain('refund.status');
    });

    it('needs a payment behind every refund, and refunds whole centavos only (rule 5)', async () => {
        const payment = buildPayment({ status: 'succeeded' });
        const refund = buildRefund(payment);

        const noPayment = { ...refund, paymentId: undefined as never };
        expect(await invalidPaths(build({ refund: noPayment }))).toContain('refund.paymentId');
        const fraction = { ...refund, amountCentavos: 100.5 };
        expect(await invalidPaths(build({ refund: fraction }))).toContain('refund.amountCentavos');
        const reason = { ...refund, reason: 'changed_mind' as never };
        expect(await invalidPaths(build({ refund: reason }))).toContain('refund.reason');
    });

    it('defaults the confirmation e-mail to queued with no sentAt', async () => {
        const fields = buildBooking();
        const doc = new BookingModel({
            ...fields,
            confirmationEmail: { toEmail: fields.email },
        });
        expect(doc.confirmationEmail).toMatchObject({ status: 'queued', sentAt: null });
        expect(await invalidPaths(doc)).toEqual([]);
        expect(await invalidPaths(build({ confirmationEmail: {} as never }))).toContain(
            'confirmationEmail.toEmail',
        );
    });

    it('moves updatedAt on every write, a refund update included', async () => {
        clock = useFakeClock('2026-12-06T10:00');
        const payment = buildPayment({ status: 'succeeded' });
        const doc = build({ status: 'cancelled', refund: buildRefund(payment) });
        await doc.save();
        const created = (await BookingModel.findById(doc._id).lean())?.updatedAt as Date;
        expect(created).toEqual(clock.now());

        clock.advance(5);
        await BookingModel.updateOne(
            { _id: doc._id },
            { $set: { 'refund.status': 'refunded', 'refund.updatedAt': clock.now() } },
        );

        const after = await BookingModel.findById(doc._id).lean();
        expect(after?.refund?.status).toBe('refunded');
        expect(after?.updatedAt.getTime()).toBe(created.getTime() + 5 * 60_000);
        expect(after?.createdAt).toEqual(created);
    });

    it('has no TTL index: bookings are never deleted', () => {
        const ttl = BookingModel.schema
            .indexes()
            .filter(([, options]) => options?.expireAfterSeconds !== undefined);
        expect(ttl).toEqual([]);
    });

    it('keeps its reference, owner, hold, payment, event, lines and totals when an update tries to change them, nested paths included', async () => {
        const doc = build();
        await doc.save();
        const before = await mongoose.connection.collection('bookings').findOne({ _id: doc._id });

        await BookingModel.updateOne(
            { _id: doc._id },
            {
                $set: {
                    ref: 'HHB-990101-0001',
                    userId: new mongoose.Types.ObjectId(),
                    holdId: new mongoose.Types.ObjectId(),
                    paymentId: new mongoose.Types.ObjectId(),
                    items: [],
                    qty: 1,
                    totalCentavos: 1,
                    currency: 'PHP',
                    'event.title': 'Changed',
                    'event.venue.city': 'Elsewhere',
                    'items.0.unitPriceCentavos': 1,
                    'items.0.qty': 6,
                },
            },
        );
        const loaded = await BookingModel.findById(doc._id);
        if (!loaded) throw new Error('missing');
        loaded.set('ref', 'HHB-990101-0002');
        loaded.set('totalCentavos', 5);
        await loaded.save();

        const after = await mongoose.connection.collection('bookings').findOne({ _id: doc._id });
        for (const field of [
            'ref',
            'userId',
            'holdId',
            'paymentId',
            'items',
            'qty',
            'totalCentavos',
            'event',
        ]) {
            expect(after?.[field]).toEqual(before?.[field]);
        }
    });
});
