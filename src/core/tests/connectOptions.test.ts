import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from '../config/env.js';
import { connectDB, mongoConnectOptions } from '../loaders/connectToMongo.js';
import { UserSchema } from '../../mods/users/db/user.model.js';
import { migrateUp } from '../../tests/migrate.js';
import { uniqueTestDbName, withDatabase } from '../../tests/testTarget.js';

afterEach(() => {
    vi.restoreAllMocks();
});

describe('mongo connect options', () => {
    it('turns autoIndex off in production, so migrations own every index', () => {
        expect(mongoConnectOptions('production').autoIndex).toBe(false);
        expect(mongoConnectOptions('development').autoIndex).toBe(true);
        expect(mongoConnectOptions('test').autoIndex).toBe(true);
    });

    it('connectDB passes the options for the current NODE_ENV', async () => {
        const connect = vi.spyOn(mongoose, 'connect').mockResolvedValue(mongoose);

        await connectDB();

        expect(connect).toHaveBeenCalledWith(env.MONGO_URI, mongoConnectOptions());
    });

    it('the User model writes to `users`, which has the unique email index', async () => {
        const User = mongoose.model('User');
        const indexes = await mongoose.connection.collection('users').indexes();
        const email = indexes.find((index) => index.name === 'email_1');

        expect(User.collection.collectionName).toBe('users');
        expect(email?.unique).toBe(true);
    });

    it('with autoIndex off (production), the migrated database still rejects a duplicate email', async () => {
        // A scratch database on the same test server, so the shared one is not touched
        const uri = withDatabase(env.MONGO_URI, uniqueTestDbName(process.pid, Date.now() + 1));
        await migrateUp(uri);
        const conn = await mongoose
            .createConnection(uri, mongoConnectOptions('production'))
            .asPromise();
        try {
            const User = conn.model('User', UserSchema);
            const user = (email: string) => ({
                firstName: 'Ana',
                lastName: 'Reyes',
                email,
                passwordHash: 'x',
            });
            await User.create(user('dup@example.com'));

            await expect(User.create(user('dup@example.com'))).rejects.toMatchObject({
                code: 11000,
            });
            const names = (await conn.collection('users').indexes()).map((index) => index.name);
            expect(names).toEqual(['_id_', 'email_1']); // Mongoose built nothing of its own
        } finally {
            await conn.dropDatabase();
            await conn.close();
        }
    });
});
