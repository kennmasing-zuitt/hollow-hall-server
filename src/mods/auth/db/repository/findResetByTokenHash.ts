import type { Session } from '../../../../core/db/withTransaction.js';
import { PasswordResetModel } from '../passwordReset.model.js';
import { PasswordReset } from '../passwordReset.types.js';

export const findResetByTokenHash = async (
    tokenHash: string,
    session?: Session,
): Promise<PasswordReset | null> =>
    PasswordResetModel.findOne({ tokenHash })
        .session(session ?? null)
        .lean<PasswordReset>();
