import type { Session } from '../../../core/db/withTransaction.js';
import { usersRepository } from '../db/repository/index.js';

export const existsByEmail = async (email: string, session?: Session): Promise<boolean> => {
    return usersRepository.existsByEmail(email, session);
};
