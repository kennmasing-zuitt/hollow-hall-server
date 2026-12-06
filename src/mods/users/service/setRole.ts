import type { Session } from '../../../core/db/withTransaction.js';
import { UserRole } from '../db/users.enum.js';
import { User } from '../db/users.types.js';
import { usersRepository } from '../db/repository/index.js';

export const setRole = async (
    id: string,
    role: UserRole,
    session?: Session,
): Promise<User | null> => {
    return usersRepository.setRole(id, role, session);
};
