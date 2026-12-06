// tests/setup.ts
// Runs before every test file (see setupFiles in vitest.config.ts).
import mongoose from 'mongoose';
import { beforeAll, afterEach, afterAll } from 'vitest';
import { env } from '../core/config/env.js';
import { CHANGELOG_COLLECTION } from '../core/db/migrationStatus.js';
import { connectDB, disconnectDB } from '../core/loaders/connectToMongo.js';
import { assertSafeTestTarget, assertSafeTestUri } from './testTarget.js';

beforeAll(async () => {
    // Environment, host and name are checked before connecting
    assertSafeTestUri({ nodeEnv: env.NODE_ENV, uri: env.MONGO_URI });
    await connectDB();
    // Safety guard: tests delete data, so never run them against a real database. It checks
    // NODE_ENV, host, the exact database name and the replica set before any delete.
    try {
        const hello = await mongoose.connection.db?.admin().command({ hello: 1 });
        assertSafeTestTarget({
            nodeEnv: env.NODE_ENV,
            uri: env.MONGO_URI,
            dbName: mongoose.connection.name,
            hello: hello ?? {},
        });
    } catch (err) {
        await disconnectDB();
        throw err;
    }
});

afterEach(async () => {
    // Start every test from an empty database. The migration changelog stays, and so do the
    // indexes (deleting documents does not drop them).
    const db = mongoose.connection.db;
    if (!db) return;
    const collections = await db.collections();
    await Promise.all(
        collections
            .filter((c) => c.collectionName !== CHANGELOG_COLLECTION)
            .map((c) => c.deleteMany({})),
    );
});

afterAll(async () => {
    await disconnectDB();
});
