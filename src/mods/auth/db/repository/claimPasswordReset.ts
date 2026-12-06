import type { Session } from '../../../../core/db/withTransaction.js';
import { PasswordResetModel } from '../passwordReset.model.js';
import { PasswordReset } from '../passwordReset.types.js';

// The single-use rule: one conditional write marks the link used. Of several callers with the
// same token exactly one gets the document back, the rest get null (used, expired or gone).
export const claimPasswordReset = async (
    tokenHash: string,
    now: Date,
    session?: Session,
): Promise<PasswordReset | null> =>
    PasswordResetModel.findOneAndUpdate(
        { tokenHash, usedAt: null, expiresAt: { $gt: now } },
        { $set: { usedAt: now } },
        { returnDocument: 'after', session },
    ).lean<PasswordReset>();
