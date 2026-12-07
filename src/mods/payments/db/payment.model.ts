import { model, Schema } from 'mongoose';
import { CURRENCIES } from '../../holds/db/hold.model.js';

// ERD v7 `payments`: one attempt to pay for one hold. Money is whole centavos. A payment is
// never deleted and has no TTL. `status` and `verifiedAt` change only through
// paymentsRepository.settle (a conditional write from `processing`, after a verified provider
// read). No card number, token or provider answer is stored. Indexes come from migrations.

export const PAYMENT_STATUSES = ['processing', 'succeeded', 'failed'] as const;
export const PAYMENT_METHODS = ['gcash', 'maya', 'card'] as const;
// The most provider event ids kept on one payment (the newest ones)
export const MAX_PROVIDER_EVENT_IDS = 20;

const isWhole = (value: unknown): boolean => Number.isSafeInteger(value);

export const PaymentSchema = new Schema(
    {
        holdId: { type: Schema.Types.ObjectId, required: true, immutable: true },
        userId: { type: Schema.Types.ObjectId, required: true, immutable: true },
        method: { type: String, enum: PAYMENT_METHODS, required: true, immutable: true },
        status: { type: String, enum: PAYMENT_STATUSES, required: true, default: 'processing' },
        amountCentavos: {
            type: Number,
            required: true,
            immutable: true,
            min: 1,
            validate: isWhole,
        },
        currency: {
            type: String,
            enum: CURRENCIES,
            required: true,
            default: 'PHP',
            immutable: true,
        },
        ref: { type: String, required: true, immutable: true, match: /^HHP-\d{6}-\d{4,}$/ },
        failureCode: { type: String, trim: true, maxlength: 60 },
        // The booking this payment confirmed (or the failed booking that holds its refund intent)
        bookingRef: { type: String, match: /^HHB-\d{6}-\d{4,}$/ },
        provider: { type: String, trim: true, required: true, maxlength: 20, immutable: true },
        providerPaymentId: { type: String, trim: true, maxlength: 100 },
        verifiedAt: { type: Date },
        idempotencyKey: {
            type: String,
            trim: true,
            required: true,
            minlength: 1,
            maxlength: 100,
            immutable: true,
        },
        providerEventIds: {
            type: [{ type: String, trim: true, maxlength: 100 }],
            default: [],
            validate: (ids: string[]) => ids.length <= MAX_PROVIDER_EVENT_IDS,
        },
    },
    { collection: 'payments', timestamps: true, versionKey: false },
);

export const PaymentModel = model('Payment', PaymentSchema);
