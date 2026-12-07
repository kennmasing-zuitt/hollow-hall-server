import type { ClientSession, Types } from 'mongoose';
import { HoldModel } from '../hold.model.js';
import type { HoldRecord } from '../hold.types.js';

// Any hold by id, for the services that act for the system (payment settle, hold expiry). The
// routes read a hold through findOwnedById, which keeps the owner in the query.
export const findById = async (
    id: Types.ObjectId | string,
    session?: ClientSession,
): Promise<HoldRecord | null> => {
    return HoldModel.findById(id)
        .session(session ?? null)
        .lean<HoldRecord>();
};
