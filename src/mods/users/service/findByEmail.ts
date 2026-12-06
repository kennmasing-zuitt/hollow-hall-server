import type { Session } from '../../../core/db/withTransaction.js';
import { User } from '../db/users.types.js';
import { usersRepository } from '../db/repository/index.js';

export const findByEmail = async (email: string, session?: Session): Promise<User | null> => {
    return usersRepository.findByEmail(email, session);
};
