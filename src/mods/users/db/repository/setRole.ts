import type { Session } from '../../../../core/db/withTransaction.js';
import { UserRole } from '../users.enum.js';
import { User } from '../users.types.js';
import { UserModel } from '../user.model.js';

// One atomic write; returns null when the id matches no user. `updatedAt` moves with it.
export const setRole = async (
    id: string,
    role: UserRole,
    session?: Session,
): Promise<User | null> =>
    UserModel.findByIdAndUpdate(id, { role }, { returnDocument: 'after', runValidators: true })
        .session(session ?? null)
        .lean<User>();
