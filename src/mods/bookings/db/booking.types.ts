import type { InferSchemaType, Require_id } from 'mongoose';
import type { BOOKING_STATUSES, BookingSchema, EMAIL_STATUSES } from './booking.model.js';

export type BookingStatus = (typeof BOOKING_STATUSES)[number];
export type EmailStatus = (typeof EMAIL_STATUSES)[number];

type StoredBooking = Require_id<InferSchemaType<typeof BookingSchema>>;

// A booking as the repositories return it (lean). `qrSecret` has `select: false`, so a normal
// read does not have it: only `findOwnedByRefWithSecret` returns it.
export type BookingRecord = Omit<StoredBooking, 'qrSecret'>;
export type BookingWithSecret = BookingRecord & { qrSecret: string };
// A booking line as it is written (a plain object: the stored type is a Mongoose subdocument)
export interface BookingLineRecord {
    tierId: string;
    name: string;
    type: 'ga' | 'vip';
    qty: number;
    unitPriceCentavos: number;
    inclusions: string[];
}

// The embedded refund of a booking (one per booking, reused by every retry)
export type RefundRecord = NonNullable<BookingRecord['refund']>;
export type RefundStatus = RefundRecord['status'];
// A booking as the admin refund list reads it: only what a row needs. Never the QR code, the
// e-mail, the payment summary or the refund's provider id and idempotency key (the DTO drops those).
export type RefundListRecord = Pick<BookingRecord, 'ref' | 'name' | 'totalCentavos'> & {
    event: Pick<BookingRecord['event'], 'id' | 'title'>;
    refund: RefundRecord;
};
