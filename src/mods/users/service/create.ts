import { CreateUserData, PublicUser } from '../db/users.types.js';
import { usersRepository } from '../db/repository/index.js';

export const create = async (data: CreateUserData): Promise<PublicUser> => {
    return usersRepository.create({
        name: data.name.trim(),
        email: data.email.trim().toLowerCase(),
        password: data.password,
    });
};
