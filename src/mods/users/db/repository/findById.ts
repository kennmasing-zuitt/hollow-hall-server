import { Types } from 'mongoose';
import { User } from '../users.types.js';
import { UserModel } from '../user.model.js';

export const findById = async (id: string): Promise<User | null> => {
    if (!Types.ObjectId.isValid(id)) return null;
    return UserModel.findById(id).lean<User>();
};
