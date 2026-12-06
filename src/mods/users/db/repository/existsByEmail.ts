import type { Session } from '../../../../core/db/withTransaction.js';
import { UserModel } from '../user.model.js';

// Asks only whether the email is taken: no document is read.
export const existsByEmail = async (email: string, session?: Session): Promise<boolean> =>
    (await UserModel.exists({ email: email.trim().toLowerCase() }).session(session ?? null)) !==
    null;
