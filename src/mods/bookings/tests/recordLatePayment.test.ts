import { describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { withTransaction } from '../../../core/db/withTransaction.js';
import { newId } from '../../../tests/fixtures/index.js';
import { holdOf, insertEventWithHeld, tierCounts } from '../../holds/tests/holds.helpers.js';
import { BookingModel } from '../db/booking.model.js';
import { bookingsService } from '../service/index.js';
import { bookingDoc, payment } from './bookings.helpers.js';

const late = (holdId: mongoose.Types.ObjectId, amountCentavos = 300_000) =>
    withTransaction((session) =>
        bookingsService.recordLatePayment(
            { holdId, paymentId: newId(), payment: payment(), amountCentavos },
            session,
        ),
    );

describe('recordLatePayment (statechart rule 4)', () => {
    it('keeps the late money as a failed booking with a pending late_payment refund', async () => {
        const { hold, event } = await insertEventWithHeld();
        const before = await tierCounts(event._id);

        const booking = await late(hold._id);

        expect(booking.ref).toMatch(/^HHB-\d{6}-\d{4,}$/);
        const stored = await bookingDoc(booking.ref);
        expect(stored).toMatchObject({
            status: 'failed',
            holdId: hold._id,
            totalCentavos: 300_000,
            refund: {
                status: 'pending',
                reason: 'late_payment',
                amountCentavos: 300_000,
                attempts: 0,
            },
        });
        expect(stored?.qrSecret).toBeUndefined();
        expect(stored?.confirmationEmail).toBeUndefined();
        expect(stored?.confirmedAt).toBeUndefined();
        // no stock moves and the hold is not touched
        expect(await tierCounts(event._id)).toEqual(before);
        expect((await holdOf(hold._id))?.status).toBe('active');
    });

    it('refunds the amount the provider took, which may differ from the hold total', async () => {
        const { hold } = await insertEventWithHeld();

        const booking = await late(hold._id, 100);

        expect((await bookingDoc(booking.ref))?.refund).toMatchObject({ amountCentavos: 100 });
    });

    it('is all or nothing: a second record for the same hold is refused and rolls back its reference', async () => {
        const { hold } = await insertEventWithHeld();
        await late(hold._id);

        await expect(late(hold._id)).rejects.toThrow();

        expect(await mongoose.connection.collection('bookings').countDocuments()).toBe(1);
        const seq = await mongoose.connection
            .collection<{ _id: string; seq: number }>('counters')
            .find({ _id: /^HHB-/ })
            .toArray();
        expect(seq.map((c) => c.seq)).toEqual([1]);
    });
});

describe('a confirmed booking still needs its e-mail record and ticket code', () => {
    const problems = async (doc: InstanceType<typeof BookingModel>): Promise<string[]> => {
        try {
            await doc.validate();
            return [];
        } catch (err) {
            return Object.keys((err as mongoose.Error.ValidationError).errors);
        }
    };

    it('is invalid without confirmationEmail, valid for a failed booking without one', async () => {
        const base = {
            ref: 'HHB-261206-0001',
            userId: newId(),
            holdId: newId(),
            paymentId: newId(),
            event: {
                id: newId(),
                title: 'T',
                startsAt: new Date(),
                venue: { label: 'V', city: 'C' },
            },
            items: [{ tierId: 'ga', name: 'GA', type: 'ga', qty: 1, unitPriceCentavos: 100 }],
            qty: 1,
            totalCentavos: 100,
            name: 'Ana Reyes',
            email: 'ana@example.com',
            payment: { method: 'card', ref: 'HHP-261206-0001', verifiedAt: new Date() },
        };

        const confirmed = new BookingModel({ ...base, status: 'confirmed', qrSecret: 'ABCDEF' });
        const failed = new BookingModel({ ...base, status: 'failed' });

        expect(await problems(confirmed)).toContain('confirmationEmail');
        expect(await problems(failed)).toEqual([]);
    });
});
