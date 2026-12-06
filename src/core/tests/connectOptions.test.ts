import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from '../config/env.js';
import { connectDB, mongoConnectOptions } from '../loaders/connectToMongo.js';
import { UserSchema } from '../../mods/users/db/user.model.js';
import { uniqueTestDbName, withDatabase } from '../../tests/testTarget.js';

afterEach(() => {
    vi.restoreAllMocks();
});

// Production regression guard (EBS-53 review 1): migration 0001 guards `users`, but the User
// model still writes to the collection `User`. Register detects a duplicate email through the
// unique index on that collection, so the connect options must build it in every environment.
// TODO(EBS-55): when the model moves to `users`, replace this with a check on `users`.
describe('mongo connect options', () => {
    it('connectDB passes the options with autoIndex on, whatever NODE_ENV is', async () => {
        const connect = vi.spyOn(mongoose, 'connect').mockResolvedValue(mongoose);

        await connectDB();

        expect(connect).toHaveBeenCalledWith(env.MONGO_URI, mongoConnectOptions());
        expect(mongoConnectOptions().autoIndex).toBe(true);
    });

    it('the live user collection gets a unique email index from those options', async () => {
        // A scratch database on the same test server, so the shared one is not touched
        const uri = withDatabase(env.MONGO_URI, uniqueTestDbName(process.pid, Date.now() + 1));
        const conn = await mongoose.createConnection(uri, mongoConnectOptions()).asPromise();
        try {
            const User = conn.model('User', UserSchema);
            await User.init();

            const indexes = await conn.collection('User').indexes();
            const email = indexes.find((index) => index.name === 'email_1');
            expect(User.collection.collectionName).toBe('User');
            expect(email?.unique).toBe(true);
        } finally {
            await conn.dropDatabase();
            await conn.close();
        }
    });
});
