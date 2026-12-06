// vitest.config.ts (project root)
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { defineConfig } from 'vitest/config';
import { uniqueTestDbName, withDatabase } from './src/tests/testTarget.js';

// Load .env.test when it exists. In CI there's no file; the workflow sets the variables instead.
const fileEnv = existsSync('.env.test') ? parseEnv(readFileSync('.env.test', 'utf8')) : {};
const baseUri =
    fileEnv.MONGO_URI ??
    process.env.MONGO_URI ??
    'mongodb://localhost:27017/hollow-hall-test?replicaSet=rs0';

// Every run gets its own database (hollow-hall-test-<id>). The name in MONGO_URI is only a
// default: it is replaced here, so a run never shares or reuses a database. globalSetup migrates
// it before the first test and drops it after the last one.
const testEnv = {
    ...fileEnv,
    NODE_ENV: 'test',
    // Tests check the production cookie (Secure), whatever the development default is
    SESSION_COOKIE_SECURE: 'true',
    MONGO_URI: withDatabase(baseUri, uniqueTestDbName()),
};

export default defineConfig({
    test: {
        env: testEnv as Record<string, string>,
        include: ['src/**/*.test.ts'],
        globalSetup: ['src/tests/globalSetup.ts'],
        setupFiles: ['src/tests/setup.ts'],
        // All test files share one database, so run them one at a time
        fileParallelism: false,
        testTimeout: 15_000,
    },
});
