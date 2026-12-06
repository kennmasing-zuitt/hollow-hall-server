import type { Types } from 'mongoose';
import type { Session } from '../../../../core/db/withTransaction.js';
import { PasswordResetModel } from '../passwordReset.model.js';

// Deletes the user's other links that were never used (ERD: a successful reset cancels them).
// The used link stays until its TTL. Returns how many were deleted.
export const deleteOpenResetsExcept = async (
    userId: Types.ObjectId,
    keepId: Types.ObjectId,
    session?: Session,
): Promise<number> => {
    const result = await PasswordResetModel.deleteMany(
        { userId, usedAt: null, _id: { $ne: keepId } },
        { session },
    );
    return result.deletedCount;
};
