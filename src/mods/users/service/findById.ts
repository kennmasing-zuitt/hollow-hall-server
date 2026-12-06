import type { Session } from '../../../core/db/withTransaction.js';
import { User } from '../db/users.types.js';
import { usersRepository } from '../db/repository/index.js';

// A plain object without the password hash (the field is not selected).
export const findById = async (id: string, session?: Session): Promise<User | null> => {
    return usersRepository.findById(id, session);
};
