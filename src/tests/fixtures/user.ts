import mongoose from 'mongoose';
import { newId, nextNumber, type ObjectId } from './ids.js';

// A user as stored (ERD v7 `users`). `name` is computed by the API, so it is not here.
export type UserDoc = {
    _id: ObjectId;
    firstName: string;
    lastName: string;
    email: string;
    passwordHash: string;
    mobile?: string;
    address?: { city?: string };
    role: 'customer' | 'admin';
    createdAt: Date;
    updatedAt: Date;
};

// Shaped like a bcrypt hash, but it matches no password.
export const FAKE_PASSWORD_HASH = `$2b$04$${'x'.repeat(53)}`;

// TODO(EBS-55): insertUser switches to the User model once it writes to `users`.
export function buildUser(overrides: Partial<UserDoc> = {}): UserDoc {
    const n = nextNumber();
    const now = new Date();
    return {
        _id: newId(),
        firstName: 'Ana',
        lastName: 'Reyes',
        email: `user-${n}@example.com`,
        passwordHash: FAKE_PASSWORD_HASH,
        mobile: '+639171234567',
        address: { city: 'Makati' },
        role: 'customer',
        createdAt: now,
        updatedAt: now,
        ...overrides,
    };
}

export async function insertUser(overrides: Partial<UserDoc> = {}): Promise<UserDoc> {
    const doc = buildUser(overrides);
    await mongoose.connection.collection('users').insertOne({ ...doc });
    return doc;
}
