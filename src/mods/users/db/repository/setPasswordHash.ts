import type { Session } from '../../../../core/db/withTransaction.js';
import { UserModel } from '../user.model.js';

// One atomic write (`updatedAt` moves with it). Returns false when the id matches no user, so
// the caller can abort its transaction instead of reporting a change that did not happen.
export const setPasswordHash = async (
    id: string,
    passwordHash: string,
    session?: Session,
): Promise<boolean> => {
    const result = await UserModel.updateOne({ _id: id }, { $set: { passwordHash } }, { session });
    return result.matchedCount === 1 && result.modifiedCount === 1;
};
