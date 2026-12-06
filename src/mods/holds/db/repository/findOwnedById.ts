import type { ClientSession, Types } from 'mongoose';
import { HoldModel } from '../hold.model.js';
import type { HoldRecord } from '../hold.types.js';

// A customer reads only their own hold: the owner is part of the query, so another user's hold
// looks the same as one that does not exist.
export const findOwnedById = async (
    id: Types.ObjectId | string,
    userId: Types.ObjectId | string,
    session?: ClientSession,
): Promise<HoldRecord | null> => {
    return HoldModel.findOne({ _id: id, userId })
        .session(session ?? null)
        .lean<HoldRecord>();
};
