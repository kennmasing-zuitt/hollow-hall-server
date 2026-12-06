import type { User } from '../../../../users/db/users.types.js';

// The profile page's shape (the client mock's toProfile). A mobile or city the user never set
// comes back as "". The photo is not part of it: no route serves one yet.
export interface Profile {
    firstName: string;
    lastName: string;
    email: string;
    mobile: string;
    city: string;
    memberSince: string;
}

export const toProfile = (user: User): Profile => ({
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    mobile: user.mobile ?? '',
    city: user.address?.city ?? '',
    memberSince: user.createdAt.toISOString(),
});
