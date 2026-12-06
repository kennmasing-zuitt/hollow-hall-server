import mongoose from 'mongoose';
import type { Session } from '../../../../core/db/withTransaction.js';

// The `sessions` collection is owned by connect-mongo (stringify: false), so the user id sits at
// `session.userId` (indexed by migration 0002). Returns how many sessions were deleted.
export const deleteUserSessions = async (
    userId: string,
    options: { session?: Session } = {},
): Promise<number> => {
    const result = await mongoose.connection
        .collection('sessions')
        .deleteMany({ 'session.userId': userId }, options);
    return result.deletedCount;
};
