import { model, Schema } from 'mongoose';
import { orderProblems } from '../../../shared/orders.js';

// ERD v7 `holds`. A hold keeps stock for one buyer until `expiresAt`. Money is whole centavos;
// `items` keeps every tier line, `qty` is all tickets (1 to 6) and `totalCentavos` is the sum of
// the lines. Only the holds service changes `status`, always with a conditional write (see
// shared/lifecycle/transitions.ts). Indexes come from migrations, never from this schema.

export const HOLD_STATUSES = ['active', 'expired', 'released', 'paid'] as const;
export const CURRENCIES = ['PHP'] as const;

const isWhole = (value: unknown): boolean => Number.isSafeInteger(value);

const OrderLineSchema = new Schema(
    {
        tierId: { type: String, trim: true, required: true, minlength: 1, maxlength: 40 },
        name: { type: String, trim: true, required: true, minlength: 1, maxlength: 60 },
        qty: { type: Number, required: true, min: 1, max: 6, validate: isWhole },
        unitPriceCentavos: { type: Number, required: true, min: 1, validate: isWhole },
        inclusions: { type: [{ type: String, trim: true, maxlength: 120 }], default: [] },
    },
    { _id: false },
);

export const HoldSchema = new Schema(
    {
        userId: { type: Schema.Types.ObjectId, required: true, immutable: true },
        eventId: { type: Schema.Types.ObjectId, required: true, immutable: true },
        status: { type: String, enum: HOLD_STATUSES, required: true, default: 'active' },
        expiresAt: { type: Date, required: true },
        holdMinutes: { type: Number, required: true, min: 1, validate: isWhole },
        // What the checkout page shows without a second request; `venue` is the label
        event: {
            type: new Schema(
                {
                    id: { type: Schema.Types.ObjectId, required: true },
                    title: { type: String, trim: true, required: true, maxlength: 120 },
                    startsAt: { type: Date, required: true },
                    venue: { type: String, trim: true, required: true, maxlength: 120 },
                },
                { _id: false },
            ),
            required: true,
        },
        purchaser: {
            type: new Schema(
                {
                    name: { type: String, trim: true, required: true, maxlength: 101 },
                    email: { type: String, trim: true, required: true, maxlength: 254 },
                    mobile: { type: String, trim: true, maxlength: 20 },
                },
                { _id: false },
            ),
            required: true,
        },
        items: { type: [OrderLineSchema], required: true },
        qty: { type: Number, required: true },
        totalCentavos: { type: Number, required: true },
        currency: { type: String, enum: CURRENCIES, required: true, default: 'PHP' },
        // Set when the hold expires or is released, never when it is paid. A TTL index deletes
        // an ended hold 30 days later; the TTL never returns stock.
        endedAt: { type: Date },
        // Optional: the same key from the same user finds the same hold (EBS-61)
        idempotencyKey: { type: String, trim: true, minlength: 1, maxlength: 100 },
    },
    // `createdAt` only: a hold has no `updatedAt` in the ERD
    {
        collection: 'holds',
        timestamps: { createdAt: true, updatedAt: false },
        versionKey: false,
    },
);

HoldSchema.pre('validate', function () {
    for (const [path, message] of orderProblems(this.items, this.qty, this.totalCentavos)) {
        this.invalidate(path, message);
    }
});

export const HoldModel = model('Hold', HoldSchema);
