import { model, Schema } from 'mongoose';
import { orderProblems } from '../../../shared/orders.js';
import { CURRENCIES } from '../../holds/db/hold.model.js';

// ERD v7 `bookings`. One booking per paid hold: it freezes the event, the tier lines, the
// prices and the buyer at confirmation, so later edits never change it. Money is whole
// centavos. Bookings are never deleted and have no TTL. Indexes come from migrations.
//
// Immutable (an update that sets them is ignored): ref, userId, holdId, paymentId, event,
// items, qty, totalCentavos, currency and qrSecret. A nested path (`event.title`, `items.0.qty`)
// is not covered by the parent's flag, so every field of the event snapshot and of a line is
// marked too. Status, refund, confirmationEmail and the
// timestamps change only through the bookings service, by conditional writes.

export const BOOKING_STATUSES = ['pending', 'confirmed', 'failed', 'cancelled'] as const;
export const REFUND_STATUSES = ['pending', 'refunded', 'failed'] as const;
export const REFUND_REASONS = ['buyer_cancel', 'event_cancelled', 'late_payment'] as const;
export const EMAIL_STATUSES = ['queued', 'sent', 'failed'] as const;
export const PAYMENT_METHODS = ['gcash', 'maya', 'card'] as const;
// An enquiry tier cannot be bought, so a booking line is general admission or VIP
export const LINE_TYPES = ['ga', 'vip'] as const;

// A 6-character code of Crockford base32 without 0, O, 1, I (and without L, U)
export const QR_SECRET = /^[2-9A-HJKMNP-TV-Z]{6}$/;

const isWhole = (value: unknown): boolean => Number.isSafeInteger(value);

const frozen = { immutable: true } as const;

const VenueSchema = new Schema(
    {
        label: { type: String, trim: true, required: true, maxlength: 120, ...frozen },
        name: { type: String, trim: true, maxlength: 120, ...frozen },
        address: { type: String, trim: true, maxlength: 200, ...frozen },
        detail: { type: String, trim: true, maxlength: 200, ...frozen },
        city: { type: String, trim: true, required: true, maxlength: 60, ...frozen },
    },
    { _id: false },
);

const EventSnapshotSchema = new Schema(
    {
        id: { type: Schema.Types.ObjectId, required: true, ...frozen },
        title: { type: String, trim: true, required: true, maxlength: 120, ...frozen },
        acts: { type: [{ type: String, trim: true, maxlength: 60 }], default: [], ...frozen },
        startsAt: { type: Date, required: true, ...frozen },
        doorsAt: { type: Date, ...frozen },
        doorsLabel: { type: String, trim: true, maxlength: 40, ...frozen },
        organiserName: { type: String, trim: true, maxlength: 80, ...frozen },
        venue: { type: VenueSchema, required: true, ...frozen },
    },
    { _id: false },
);

const BookingLineSchema = new Schema(
    {
        tierId: {
            type: String,
            trim: true,
            required: true,
            minlength: 1,
            maxlength: 40,
            ...frozen,
        },
        name: { type: String, trim: true, required: true, minlength: 1, maxlength: 60, ...frozen },
        type: { type: String, enum: LINE_TYPES, required: true, ...frozen },
        qty: { type: Number, required: true, min: 1, max: 6, validate: isWhole, ...frozen },
        unitPriceCentavos: { type: Number, required: true, min: 1, validate: isWhole, ...frozen },
        inclusions: {
            type: [{ type: String, trim: true, maxlength: 120 }],
            default: [],
            ...frozen,
        },
    },
    { _id: false },
);

// What the booking keeps of the payment (the full attempt lives in `payments`)
const PaymentSummarySchema = new Schema(
    {
        method: { type: String, enum: PAYMENT_METHODS, required: true },
        ref: { type: String, required: true },
        statementDescriptor: { type: String, trim: true, maxlength: 60 },
        verifiedAt: { type: Date, required: true },
    },
    { _id: false },
);

// One refund per booking, embedded. It refunds a payment that succeeded (statechart rule 5),
// so `paymentId` is required.
const RefundSchema = new Schema(
    {
        status: { type: String, enum: REFUND_STATUSES, required: true, default: 'pending' },
        amountCentavos: { type: Number, required: true, min: 1, validate: isWhole },
        reason: { type: String, enum: REFUND_REASONS, required: true },
        updatedAt: { type: Date, required: true },
        attempts: { type: Number, required: true, default: 0, min: 0, validate: isWhole },
        providerRefundId: { type: String, trim: true, maxlength: 100 },
        idempotencyKey: { type: String, trim: true, maxlength: 100 },
        paymentId: { type: Schema.Types.ObjectId, required: true },
    },
    { _id: false },
);

const ConfirmationEmailSchema = new Schema(
    {
        status: { type: String, enum: EMAIL_STATUSES, required: true, default: 'queued' },
        // Set only when the SMTP server accepted the message
        sentAt: { type: Date, default: null },
        toEmail: { type: String, trim: true, required: true, maxlength: 254 },
    },
    { _id: false },
);

export const BookingSchema = new Schema(
    {
        ref: { type: String, required: true, immutable: true, match: /^HHB-\d{6}-\d{4,}$/ },
        userId: { type: Schema.Types.ObjectId, required: true, immutable: true },
        holdId: { type: Schema.Types.ObjectId, required: true, immutable: true },
        paymentId: { type: Schema.Types.ObjectId, required: true, immutable: true },
        status: { type: String, enum: BOOKING_STATUSES, required: true, default: 'pending' },
        event: { type: EventSnapshotSchema, required: true, immutable: true },
        // Every tier line of the order, with the price paid. There is no stored `tier`: the
        // public `tier` is the first line.
        items: { type: [BookingLineSchema], required: true, immutable: true },
        qty: { type: Number, required: true, immutable: true },
        totalCentavos: { type: Number, required: true, immutable: true },
        currency: {
            type: String,
            enum: CURRENCIES,
            required: true,
            default: 'PHP',
            immutable: true,
        },
        // The buyer as they were at confirmation
        name: { type: String, trim: true, required: true, maxlength: 101 },
        email: { type: String, trim: true, required: true, maxlength: 254 },
        payment: { type: PaymentSummarySchema, required: true },
        // Private. Made once at confirmation. The ticket QR text `HHB1:<ref>.<qrSecret>` goes
        // only to the booking's owner: never into a list, a CSV, a log or an e-mail.
        qrSecret: { type: String, immutable: true, select: false, match: QR_SECRET },
        // Only a confirmed booking is e-mailed; a failed one (a late payment kept for its refund)
        // has none
        confirmationEmail: { type: ConfirmationEmailSchema },
        confirmedAt: { type: Date },
        cancelledAt: { type: Date },
        refund: { type: RefundSchema },
    },
    // `createdAt` and `updatedAt`: every write, refund updates included, moves `updatedAt`
    { collection: 'bookings', timestamps: true, versionKey: false },
);

BookingSchema.pre('validate', function () {
    for (const [path, message] of orderProblems(this.items, this.qty, this.totalCentavos)) {
        this.invalidate(path, message);
    }
    if (this.isNew && this.status === 'confirmed' && !this.qrSecret) {
        this.invalidate('qrSecret', 'A confirmed booking needs its ticket code.');
    }
    if (this.isNew && this.status === 'confirmed' && !this.confirmationEmail) {
        this.invalidate('confirmationEmail', 'A confirmed booking needs its confirmation e-mail.');
    }
});

export const BookingModel = model('Booking', BookingSchema);
