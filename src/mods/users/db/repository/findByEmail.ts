import type { Session } from '../../../../core/db/withTransaction.js';
import { User } from '../users.types.js';
import { UserModel } from '../user.model.js';

export const findByEmail = async (email: string, session?: Session): Promise<User | null> =>
    UserModel.findOne({ email: email.trim().toLowerCase() })
        .session(session ?? null)
        .lean<User>();
