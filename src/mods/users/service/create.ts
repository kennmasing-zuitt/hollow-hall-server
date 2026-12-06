import type { Session } from '../../../core/db/withTransaction.js';
import { CreateUserData, User } from '../db/users.types.js';
import { usersRepository } from '../db/repository/index.js';

export const create = async (data: CreateUserData, session?: Session): Promise<User> => {
    return usersRepository.create(
        {
            firstName: data.firstName.trim(),
            lastName: data.lastName.trim(),
            email: data.email.trim().toLowerCase(),
            passwordHash: data.passwordHash,
        },
        session,
    );
};
