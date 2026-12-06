import bcrypt from 'bcryptjs';
import { usersService } from '../../users/service/index.js';
import { PublicUser } from '../../users/db/users.types.js';
import { ConflictError } from '../../../shared/errors/AppError.js';

const MONGO_DUPLICATE_KEY = 11000;

const emailTaken = (): ConflictError =>
    new ConflictError('An account with this email already exists.', {
        email: 'An account with this email already exists.',
    });

export const register = async (
    name: string,
    email: string,
    password: string,
): Promise<PublicUser> => {
    const alreadyExists = await usersService.findByEmail(email);
    if (alreadyExists) throw emailTaken();

    const passwordHash = await bcrypt.hash(password, 10);
    try {
        return await usersService.create({ name, email, password: passwordHash });
    } catch (err) {
        // Two sign-ups with the same email at once: the unique index rejects the second.
        if ((err as { code?: unknown } | null)?.code === MONGO_DUPLICATE_KEY) throw emailTaken();
        throw err;
    }
};
