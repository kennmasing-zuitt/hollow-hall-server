import type { Session } from '../../../../core/db/withTransaction.js';
import { User } from '../users.types.js';
import { UserModel } from '../user.model.js';

// The only query that reads `passwordHash` (it is `select: false` everywhere else).
export const findCredentialsByEmail = async (
    email: string,
    session?: Session,
): Promise<(User & { passwordHash: string }) | null> =>
    UserModel.findOne({ email: email.trim().toLowerCase() })
        .select('+passwordHash')
        .session(session ?? null)
        .lean<User & { passwordHash: string }>();
