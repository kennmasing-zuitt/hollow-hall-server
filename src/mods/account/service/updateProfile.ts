import { NotFoundError } from '../../../shared/errors/AppError.js';
import type { UpdateProfileData, User } from '../../users/db/users.types.js';
import { usersService } from '../../users/service/index.js';

// One write; returns the user as saved. The email, role and password are not part of
// UpdateProfileData, so they cannot change here.
export const updateProfile = async (userId: string, data: UpdateProfileData): Promise<User> => {
    const user = await usersService.updateProfile(userId, data);
    if (!user) throw new NotFoundError(); // deleted after authenticate
    return user;
};
