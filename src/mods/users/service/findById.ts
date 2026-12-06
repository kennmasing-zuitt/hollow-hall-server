import { User } from '../db/users.types.js';
import { usersRepository } from '../db/repository/index.js';

// A plain object without the password (the field is not selected).
export const findById = async (id: string): Promise<User | null> => {
    return usersRepository.findById(id);
};
