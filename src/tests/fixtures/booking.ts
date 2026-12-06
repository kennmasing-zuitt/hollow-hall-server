import mongoose from 'mongoose';
import { makeRef, newId, nextNumber, type ObjectId } from './ids.js';
import type { VenueDoc } from './event.js';
import { assertOrder, sumCentavos, sumQty, type OrderLine } from './hold.js';
import type { PaymentDoc } from './payment.js';

export type RefundDoc = {
    status: 'pending' | 'refunded' | 'failed';
    amountCentavos: number;
    reason: 'buyer_cancel' | 'event_cancelled' | 'late_payment';
    updatedAt: Date;
    attempts: number;
    paymentId: ObjectId;
};

export type BookingDoc = {
    _id: ObjectId;
    ref: string;
    userId: ObjectId;
    holdId: ObjectId;
    paymentId: ObjectId;
    status: 'pending' | 'confirmed' | 'failed' | 'cancelled';
    event: {
        id: ObjectId;
        title: string;
        acts: string[];
        startsAt: Date;
        doorsAt: Date;
        venue: VenueDoc;
    };
    items: (OrderLine & { type: 'ga' | 'vip' })[];
    qty: number;
    totalCentavos: number;
    currency: 'PHP';
    name: string;
    email: string;
    payment: { method: PaymentDoc['method']; ref: string; verifiedAt: Date };
    // Private: only the owner's ticket QR shows it (HHB1:<ref>.<qrSecret>)
    qrSecret: string;
    confirmationEmail: { status: 'queued' | 'sent' | 'failed'; sentAt?: Date; toEmail: string };
    createdAt: Date;
    confirmedAt?: Date;
    updatedAt: Date;
    cancelledAt?: Date;
    refund?: RefundDoc;
};

// A refund exists only for money that was taken (statechart rule 5): it needs a payment that
// succeeded, and it refunds that payment's amount in full.
export function buildRefund(payment: PaymentDoc, overrides: Partial<RefundDoc> = {}): RefundDoc {
    if (payment.status !== 'succeeded') {
        throw new Error('A refund needs a payment that succeeded');
    }
    return {
        status: 'pending',
        amountCentavos: payment.amountCentavos,
        reason: 'buyer_cancel',
        updatedAt: new Date(),
        attempts: 0,
        paymentId: payment._id,
        ...overrides,
    };
}

export function buildBooking(overrides: Partial<BookingDoc> = {}): BookingDoc {
    const n = nextNumber();
    const now = new Date();
    const items = overrides.items ?? [
        {
            tierId: 'ga',
            name: 'General Admission',
            qty: 2,
            unitPriceCentavos: 150_000,
            inclusions: [],
            type: 'ga' as const,
        },
    ];
    const startsAt = new Date(now.getTime() + 30 * 24 * 60 * 60_000);
    const booking: BookingDoc = {
        _id: newId(),
        ref: makeRef('HHB', n, now),
        userId: newId(),
        holdId: newId(),
        paymentId: newId(),
        status: 'confirmed',
        event: {
            id: newId(),
            title: 'Hollow Hall Live',
            acts: ['The Hollows'],
            startsAt,
            doorsAt: new Date(startsAt.getTime() - 2 * 60 * 60_000),
            venue: { label: 'SMDC Festival Grounds, Parañaque', city: 'Parañaque' },
        },
        items,
        qty: sumQty(items),
        totalCentavos: sumCentavos(items),
        currency: 'PHP',
        name: 'Ana Reyes',
        email: 'ana@example.com',
        payment: { method: 'gcash', ref: makeRef('HHP', n, now), verifiedAt: now },
        qrSecret: 'K7M2QX', // 6 characters of Crockford base32 (no 0, O, 1, I)
        confirmationEmail: { status: 'sent', sentAt: now, toEmail: 'ana@example.com' },
        createdAt: now,
        confirmedAt: now,
        updatedAt: now,
        ...overrides,
    };
    assertOrder(booking.items, booking.qty, booking.totalCentavos);
    if (!/^[2-9A-HJKMNP-TV-Z]{6}$/.test(booking.qrSecret)) {
        throw new Error('qrSecret is 6 characters of Crockford base32');
    }
    return booking;
}

export async function insertBooking(overrides: Partial<BookingDoc> = {}): Promise<BookingDoc> {
    const doc = buildBooking(overrides);
    await mongoose.connection.collection('bookings').insertOne({ ...doc });
    return doc;
}
