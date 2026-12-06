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
