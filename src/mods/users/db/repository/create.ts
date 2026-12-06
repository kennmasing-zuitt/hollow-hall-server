import { CreateUserData, UserDocument } from '../../db/users.types.js';
import { UserModel } from '../../db/user.model.js';

export const create = async (data: CreateUserData): Promise<UserDocument> =>
    await UserModel.create(data);
