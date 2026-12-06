import mongoose from 'mongoose';
import { withTransaction } from '../../../core/db/withTransaction.js';
import { newId, type HoldDoc } from '../../../tests/fixtures/index.js';
import type { BookingRecord } from '../db/booking.types.js';
import { bookingsService, type PaymentSummary } from '../service/index.js';

export const payment = (overrides: Partial<PaymentSummary> = {}): PaymentSummary => ({
    method: 'gcash',
    ref: 'HHP-261206-0001',
    statementDescriptor: 'LN*THE HOLLOWS HOLLOW',
    verifiedAt: new Date('2026-12-06T02:05:00Z'),
    ...overrides,
});

// Runs convertHold in its own transaction, the way EBS-63 will after a provider "succeeded".
export function convert(
    hold: Pick<HoldDoc, '_id'>,
    paymentId = newId(),
    now?: Date,
): Promise<BookingRecord> {
    return withTransaction((session) =>
        bookingsService.convertHold(
            { holdId: hold._id, paymentId, payment: payment() },
            session,
            now,
        ),
    );
}

export const bookingDoc = async (ref: string): Promise<Record<string, unknown> | null> =>
    mongoose.connection.collection('bookings').findOne({ ref });

export const counterSeq = async (id: string): Promise<number | undefined> =>
    (
        await mongoose.connection
            .collection<{ _id: string; seq: number }>('counters')
            .findOne({ _id: id })
    )?.seq;
