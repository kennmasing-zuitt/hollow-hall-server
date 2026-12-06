import type { Session } from '../../../core/db/withTransaction.js';
import { usersRepository } from '../db/repository/index.js';

// The caller hashes the password (async bcrypt) before it gets here. False: no such user.
export const setPasswordHash = async (
    id: string,
    passwordHash: string,
    session?: Session,
): Promise<boolean> => {
    return usersRepository.setPasswordHash(id, passwordHash, session);
};
