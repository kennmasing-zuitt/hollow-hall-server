import bcrypt from 'bcryptjs';
import { usersService } from '../../users/service/index.js';
import { User } from '../../users/db/users.types.js';
import { ConflictError } from '../../../shared/errors/AppError.js';

const MONGO_DUPLICATE_KEY = 11000;
// Cost 10 stays (lead decision, EBS-55).
const BCRYPT_COST = 10;

const emailTaken = (): ConflictError =>
    new ConflictError('An account with this email already exists.', {
        email: 'An account with this email already exists.',
    });

export interface RegisterData {
    firstName: string;
    lastName: string;
    email: string;
    password: string;
}

export const register = async ({
    firstName,
    lastName,
    email,
    password,
}: RegisterData): Promise<User> => {
    if (await usersService.existsByEmail(email)) throw emailTaken();

    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
    try {
        return await usersService.create({ firstName, lastName, email, passwordHash });
    } catch (err) {
        // Two sign-ups with the same email at once: the unique index rejects the second.
        if ((err as { code?: unknown } | null)?.code === MONGO_DUPLICATE_KEY) throw emailTaken();
        throw err;
    }
};
