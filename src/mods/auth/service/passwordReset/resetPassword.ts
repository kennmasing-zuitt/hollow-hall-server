import bcrypt from 'bcryptjs';
import { withTransaction } from '../../../../core/db/withTransaction.js';
import { GoneError } from '../../../../shared/errors/AppError.js';
import { usersService } from '../../../users/service/index.js';
import { authRepository } from '../../db/repository/index.js';
import { endAllUserSessions } from '../session/endAllUserSessions.js';
import { hashResetToken } from './resetToken.js';

// Same cost as register and sign-in (lead decision, EBS-55).
const BCRYPT_COST = 10;

const linkGone = (): GoneError => new GoneError('This reset link has expired or was already used.');

// The token's format and the password's byte rule are already checked (DTO). Order:
// 1. cheap read: a missing, used or expired link answers 410 before any bcrypt work;
// 2. bcrypt, outside any transaction (a conflict retry must not hash again);
// 3. one transaction: claim the link (conditional write: only one caller wins), save the hash,
//    delete the user's other open links, end every session of the user. All or nothing.
// Returns the user id so the caller can end its own session when it belongs to this user.
export async function resetPassword({
    token,
    password,
}: {
    token: string;
    password: string;
}): Promise<{ userId: string }> {
    const tokenHash = hashResetToken(token);
    const link = await authRepository.findResetByTokenHash(tokenHash);
    if (!link || link.usedAt || link.expiresAt.getTime() <= Date.now()) throw linkGone();

    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);

    return withTransaction(async (session) => {
        const claimed = await authRepository.claimPasswordReset(tokenHash, new Date(), session);
        if (!claimed) throw linkGone(); // used or expired since the read: nothing was changed

        const userId = String(claimed.userId);
        if (!(await usersService.setPasswordHash(userId, passwordHash, session))) throw linkGone();
        await authRepository.deleteOpenResetsExcept(claimed.userId, claimed._id, session);
        await endAllUserSessions(userId, { session });
        return { userId };
    });
}
