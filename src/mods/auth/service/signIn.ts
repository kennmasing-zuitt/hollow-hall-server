import bcrypt from 'bcryptjs';
import { usersService } from '../../users/service/index.js';
import { User } from '../../users/db/users.types.js';
import { UnauthorizedError } from '../../../shared/errors/AppError.js';

// Same cost as register (lead decision, EBS-55).
const BCRYPT_COST = 10;

// An unknown email is compared against this hash, so it takes about as long as a wrong password
// and the two cannot be told apart by timing. Made once, on the first miss.
let dummyHash: Promise<string> | undefined;
const getDummyHash = (): Promise<string> =>
    (dummyHash ??= bcrypt.hash('not-a-real-password', BCRYPT_COST));

export interface SignInData {
    email: string;
    password: string;
}

const wrongCredentials = (): UnauthorizedError => new UnauthorizedError('Wrong email or password.');

// Checks the password only. The caller starts the session.
export const signIn = async ({ email, password }: SignInData): Promise<User> => {
    const found = await usersService.findCredentialsByEmail(email);
    const matches = await bcrypt.compare(password, found?.passwordHash ?? (await getDummyHash()));
    if (!found || !matches) throw wrongCredentials();
    return found.user;
};
