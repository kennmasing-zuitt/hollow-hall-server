// Runs once per `vitest run`, before any test file and after all of them.
// Lifecycle of the test database: create (first write) -> migrate -> test files, one at a time
// -> drop. The name is unique for every run (see vitest.config.ts), so two runs on one server
// never meet and a crashed run never leaves state that the next run reads.
import mongoose from 'mongoose';
import type { TestProject } from 'vitest/node';
import { migrateUp } from './migrate.js';
import { TEST_DB_NAME, assertSafeTestTarget, assertSafeTestUri } from './testTarget.js';

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
    // The URI comes from vitest.config.ts (the per-run name is already in it)
    const configuredUri = project.config.env?.MONGO_URI;
    const nodeEnv = project.config.env?.NODE_ENV ?? 'test';
    if (!configuredUri) throw new Error('Refusing to run tests: MONGO_URI is not set');
    const uri: string = configuredUri;
    // Environment, host and name first: a wrong target is never even contacted
    assertSafeTestUri({ nodeEnv, uri });

    const conn = await mongoose
        .createConnection(uri, { serverSelectionTimeoutMS: 5000 })
        .asPromise();
    const dbName = conn.name;
    try {
        const hello = await conn.db?.admin().command({ hello: 1 });
        // Before anything is written or deleted
        assertSafeTestTarget({ nodeEnv, uri, dbName, hello: hello ?? {} });
    } finally {
        await conn.close();
    }

    async function dropDatabase(): Promise<void> {
        // Never drop a database whose name is not a test name, whatever happened since
        if (!TEST_DB_NAME.test(dbName)) return;
        const drop = await mongoose.createConnection(uri).asPromise();
        try {
            await drop.dropDatabase();
        } finally {
            await drop.close();
        }
    }

    try {
        await migrateUp(uri);
    } catch (err) {
        // No teardown is returned when setup throws, so clean up here
        await dropDatabase();
        throw err;
    }

    return dropDatabase;
}
