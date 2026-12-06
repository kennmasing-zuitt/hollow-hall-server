import type { User } from '../../../../users/db/users.types.js';
import type { UserRole } from '../../../../users/db/users.enum.js';
import { usersService } from '../../../../users/service/index.js';

// What register returns (the client mock's shape).
export interface PublicUser {
    id: string;
    name: string;
    email: string;
    role: UserRole;
}

export const toPublicUser = (user: User): PublicUser => ({
    id: String(user._id),
    name: usersService.fullName(user),
    email: user.email,
    role: user.role,
});
