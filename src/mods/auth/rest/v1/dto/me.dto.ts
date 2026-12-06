import type { User } from '../../../../users/db/users.types.js';
import { RoleKey } from '../../../../users/db/users.enum.js';

export interface MeUser {
    id: string;
    name: string;
    email: string;
    role: 'customer' | 'admin';
    createdAt: Date;
}

// TODO(EBS-55): firstName, lastName, mobile and city join this shape when the users model lands.
export const toMeUser = (user: User): MeUser => ({
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.roles.some((r) => r.key === RoleKey.appAdmin) ? 'admin' : 'customer',
    createdAt: user.createdAt,
});
