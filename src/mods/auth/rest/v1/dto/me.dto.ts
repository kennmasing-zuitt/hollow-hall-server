import type { User } from '../../../../users/db/users.types.js';
import { toPublicUser, type PublicUser } from './user.dto.js';

export interface MeUser extends PublicUser {
    createdAt: Date;
}

// `createdAt` is the source of the profile's memberSince (EBS-57). Mobile, city and the split
// names join this shape with the profile ticket.
export const toMeUser = (user: User): MeUser => ({
    ...toPublicUser(user),
    createdAt: user.createdAt,
});
