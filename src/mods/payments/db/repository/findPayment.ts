import type { ClientSession, Types } from 'mongoose';
import { PaymentModel } from '../payment.model.js';
import type { PaymentRecord } from '../payment.types.js';

type Id = Types.ObjectId | string;

// A customer reads only their own payment: the owner is part of the query.
export const findOwned = (
    id: Id,
    userId: Id,
    session?: ClientSession,
): Promise<PaymentRecord | null> =>
    PaymentModel.findOne({ _id: id, userId })
        .session(session ?? null)
        .lean<PaymentRecord>();

export const findById = (id: Id, session?: ClientSession): Promise<PaymentRecord | null> =>
    PaymentModel.findById(id)
        .session(session ?? null)
        .lean<PaymentRecord>();

// The attempt this user made with this Idempotency-Key (unique per user)
export const findByUserKey = (
    userId: Id,
    idempotencyKey: string,
    session?: ClientSession,
): Promise<PaymentRecord | null> =>
    PaymentModel.findOne({ userId, idempotencyKey })
        .session(session ?? null)
        .lean<PaymentRecord>();

// The attempt of this hold that is in flight, if any (index `holdId_1`)
export const findProcessingByHold = (
    holdId: Id,
    session?: ClientSession,
): Promise<PaymentRecord | null> =>
    PaymentModel.findOne({ holdId, status: 'processing' })
        .session(session ?? null)
        .lean<PaymentRecord>();
