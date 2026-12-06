import { User } from '../db/users.types.js';

// The display name. It is computed, never stored.
export const fullName = (user: Pick<User, 'firstName' | 'lastName'>): string =>
    `${user.firstName} ${user.lastName}`;
