import type { Session } from '../../../core/db/withTransaction.js';
import { usersRepository } from '../db/repository/index.js';

// Stores the new photo key and says which one it replaced. Undefined: no such user.
export const setPhotoUrl = async (
    id: string,
    photoUrl: string,
    session?: Session,
): Promise<{ previous: string | null } | undefined> => {
    return usersRepository.setPhotoUrl(id, photoUrl, session);
};
