import type { InferSchemaType, Require_id } from 'mongoose';
import type { PAYMENT_METHODS, PAYMENT_STATUSES, PaymentSchema } from './payment.model.js';

export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

// A payment as the repositories return it (lean: a plain object, never a Mongoose document)
export type PaymentRecord = Require_id<InferSchemaType<typeof PaymentSchema>>;
