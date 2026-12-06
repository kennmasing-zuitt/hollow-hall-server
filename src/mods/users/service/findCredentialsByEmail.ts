import type { Session } from '../../../core/db/withTransaction.js';
import { User } from '../db/users.types.js';
import { usersRepository } from '../db/repository/index.js';

// For sign-in only. The hash comes back next to the user, never inside it, so it cannot end up
// in a response by passing the user on.
export const findCredentialsByEmail = async (
    email: string,
    session?: Session,
): Promise<{ user: User; passwordHash: string } | null> => {
    const found = await usersRepository.findCredentialsByEmail(email, session);
    if (!found) return null;
    const { passwordHash, ...user } = found;
    return { user, passwordHash };
};
