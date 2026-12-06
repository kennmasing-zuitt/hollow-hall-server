import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { withTransaction } from '../../../core/db/withTransaction.js';
import { insertBooking, newId } from '../../../tests/fixtures/index.js';
import {
    expectConserved,
    gaLine,
    holdOf,
    insertEventWithHeld,
    tierCounts,
    vipLine,
} from '../../holds/tests/holds.helpers.js';
import { bookingsService } from '../service/index.js';
import { convert, payment } from './bookings.helpers.js';

const noWrites = async (
    eventId: mongoose.Types.ObjectId,
    holdId: mongoose.Types.ObjectId,
    before: unknown,
) => {
    expect(await holdOf(holdId)).toMatchObject({ status: 'active' });
    expect(await holdOf(holdId)).not.toHaveProperty('endedAt');
    expect(await tierCounts(eventId)).toEqual(before);
    expect(await mongoose.connection.collection('counters').countDocuments()).toBe(0);
    await expectConserved(eventId);
};

describe('session propagation', () => {
    it('rolls back hold, stock, counter and booking together when the caller throws after convertHold', async () => {
        const { event, hold } = await insertEventWithHeld([gaLine(2), vipLine(1)]);
        const before = await tierCounts(event._id);

        await expect(
            withTransaction(async (session) => {
                const booking = await bookingsService.convertHold(
                    { holdId: hold._id, paymentId: newId(), payment: payment() },
                    session,
                );
                expect(booking.status).toBe('confirmed');
                throw new Error('boom after convert');
            }),
        ).rejects.toThrow('boom after convert');

        expect(await mongoose.connection.collection('bookings').countDocuments()).toBe(0);
        await noWrites(event._id, hold._id, before);
    });

    it('rolls everything back when the booking insert hits a duplicate payment (E11000)', async () => {
        const { event, hold } = await insertEventWithHeld([gaLine(2)]);
        const before = await tierCounts(event._id);
        const paymentId = newId();
        // a booking from another hold already uses this payment
        await insertBooking({ paymentId });

        await expect(convert(hold, paymentId)).rejects.toMatchObject({ code: 11000 });

        expect(await mongoose.connection.collection('bookings').countDocuments()).toBe(1);
        await noWrites(event._id, hold._id, before);
    });

    it('rolls everything back when the hold already has a booking (E11000 on holdId)', async () => {
        const { event, hold } = await insertEventWithHeld([gaLine(2)]);
        const before = await tierCounts(event._id);
        await insertBooking({ holdId: hold._id });

        await expect(convert(hold)).rejects.toMatchObject({ code: 11000 });

        await noWrites(event._id, hold._id, before);
    });

    it('rolls everything back when the booking is invalid', async () => {
        const { event, hold } = await insertEventWithHeld([gaLine(2)]);
        const before = await tierCounts(event._id);

        await expect(
            withTransaction((session) =>
                bookingsService.convertHold(
                    { holdId: hold._id, paymentId: newId(), payment: { ...payment(), ref: '' } },
                    session,
                ),
            ),
        ).rejects.toThrow(/validation failed/i);

        expect(await mongoose.connection.collection('bookings').countDocuments()).toBe(0);
        await noWrites(event._id, hold._id, before);
    });
});
