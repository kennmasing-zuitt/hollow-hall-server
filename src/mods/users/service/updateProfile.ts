import type { Session } from '../../../core/db/withTransaction.js';
import type { UpdateProfileData, User } from '../db/users.types.js';
import { usersRepository } from '../db/repository/index.js';

// Names are required; mobile (already +639XXXXXXXXX) and city change only when sent, and null
// clears them. Null result: no such user.
export const updateProfile = async (
    id: string,
    data: UpdateProfileData,
    session?: Session,
): Promise<User | null> => {
    return usersRepository.updateProfile(id, data, session);
};
