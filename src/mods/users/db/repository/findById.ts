import { Types } from 'mongoose';
import type { Session } from '../../../../core/db/withTransaction.js';
import { User } from '../users.types.js';
import { UserModel } from '../user.model.js';

export const findById = async (id: string, session?: Session): Promise<User | null> => {
    if (!Types.ObjectId.isValid(id)) return null;
    return UserModel.findById(id)
        .session(session ?? null)
        .lean<User>();
};
