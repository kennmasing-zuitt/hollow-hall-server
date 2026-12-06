import type { ClientSession, Types } from 'mongoose';
import { HoldModel } from '../hold.model.js';
import type { HoldRecord } from '../hold.types.js';

// The hold this user made with this idempotency key (unique per user, see index
// `userId_1_idempotencyKey_1`). Another user's key never matches.
export const findOwnedByKey = async (
    userId: Types.ObjectId | string,
    idempotencyKey: string,
    session?: ClientSession,
): Promise<HoldRecord | null> => {
    return HoldModel.findOne({ userId, idempotencyKey })
        .session(session ?? null)
        .lean<HoldRecord>();
};
