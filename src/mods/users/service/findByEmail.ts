import { User } from '../db/users.types.js';
import { usersRepository } from '../db/repository/index.js';

export const findByEmail = async (email: string): Promise<User | null> => {
    return usersRepository.findByEmail(email);
};
