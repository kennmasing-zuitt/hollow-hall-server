import { NotFoundError } from '../../../shared/errors/AppError.js';
import type { User } from '../../users/db/users.types.js';
import { usersService } from '../../users/service/index.js';

// The signed-in user's own record. The id comes from the session, never from the request.
export const getProfile = async (userId: string): Promise<User> => {
    const user = await usersService.findById(userId);
    if (!user) throw new NotFoundError(); // deleted after authenticate
    return user;
};
