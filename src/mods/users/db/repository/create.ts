import type { Session } from '../../../../core/db/withTransaction.js';
import { CreateUserData, User } from '../users.types.js';
import { UserModel } from '../user.model.js';

// Returns the stored user without the password hash.
export const create = async (data: CreateUserData, session?: Session): Promise<User> => {
    const [doc] = await UserModel.create([data], { session });
    const { passwordHash: _passwordHash, ...user } = doc!.toObject();
    return user;
};
