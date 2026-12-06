import type { Session } from '../../../../core/db/withTransaction.js';
import { authRepository } from '../../db/repository/index.js';

// Ends every session of one user, on every device. Internal: a password reset or change calls it
// (EBS-73), in the same transaction when it passes one. Returns how many sessions ended.
export async function endAllUserSessions(
    userId: string,
    options: { session?: Session } = {},
): Promise<number> {
    return authRepository.deleteUserSessions(userId, options);
}
