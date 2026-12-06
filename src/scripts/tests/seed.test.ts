import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { indexProblems } from '../../core/db/migrationStatus.js';
import { insertUser } from '../../tests/fixtures/index.js';
import {
    isLocalUri,
    localOnlyRefusal,
    resetDomainData,
    resetRefusal,
    seedRefusal,
} from '../seedGuards.js';

const run = promisify(execFile);

describe('seed guards', () => {
    it('refuses production', () => {
        expect(seedRefusal({ isProduction: true })).toMatch(/production/);
        expect(seedRefusal({ isProduction: false })).toBeNull();
    });

    it('knows which URIs are local', () => {
        for (const uri of [
            'mongodb://localhost:27017/hollow-hall?replicaSet=rs0',
            'mongodb://127.0.0.1/x',
            'mongodb://[::1]:27017/x',
            'mongodb://user:pass@localhost:27017/x',
            'mongodb://LOCALHOST,127.0.0.1:27018/x',
        ]) {
            expect(isLocalUri(uri), uri).toBe(true);
        }
        for (const uri of [
            'mongodb://db.example.com:27017/x',
            'mongodb://localhost.evil.com/x',
            'mongodb://localhost@evil.com/x', // "localhost" is the user name here
            'mongodb://localhost,db.example.com/x',
            'mongodb+srv://cluster.example.net/x',
            'mongodb+srv://localhost/x',
            'not a uri',
            '',
        ]) {
            expect(isLocalUri(uri), uri).toBe(false);
        }
    });

    it('refuses --reset on a remote host, and its text never holds the URI', () => {
        const uri = 'mongodb://admin:SENTINEL_PASSWORD@db.example.com:27017/hollow-hall-test';

        const refusal = resetRefusal(uri);

        expect(refusal).toMatch(/not local/);
        expect(refusal).not.toContain('SENTINEL_PASSWORD');
        expect(refusal).not.toContain('db.example.com');
        expect(resetRefusal('mongodb://localhost:27017/hollow-hall')).toBeNull();
    });

    it('refuses a plain seed on a remote host, and its text never holds the URI', () => {
        const refusal = localOnlyRefusal('mongodb://admin:***@db.example.com:27017/hollow-hall');

        expect(refusal).toMatch(/Refusing to seed.*not local/);
        expect(refusal).not.toContain('db.example.com');
        expect(localOnlyRefusal('mongodb+srv://cluster.example.net/x')).not.toBeNull();
        expect(localOnlyRefusal('mongodb://localhost:27017/hollow-hall')).toBeNull();
    });
});

describe('resetDomainData', () => {
    it('empties domain collections but keeps the changelog and the indexes', async () => {
        const db = mongoose.connection.db;
        if (!db) throw new Error('not connected');
        await insertUser();
        await db.collection('holds').insertOne({ status: 'active' });
        const changelogBefore = await db.collection('changelog').countDocuments();
        expect(changelogBefore).toBeGreaterThan(0); // global setup migrated this database

        const cleared = await resetDomainData(db);

        expect(cleared).toEqual(expect.arrayContaining(['users', 'holds']));
        expect(cleared).not.toContain('changelog');
        expect(await db.collection('users').countDocuments()).toBe(0);
        expect(await db.collection('holds').countDocuments()).toBe(0);
        expect(await db.collection('changelog').countDocuments()).toBe(changelogBefore);
        // The database is not dropped, so the required indexes are still there
        expect(await indexProblems(db)).toEqual([]);
    });
});

// The real script, started in its own process: it must stop before it connects.
describe('seed script', () => {
    const baseEnv = {
        LOG_LEVEL: 'info',
        SESSION_SECRET: 'seed-test-only-secret-0123456789abcdef0123',
        CORS_ORIGINS: 'http://localhost:5173',
        // required in production (EBS-72)
        SMTP_HOST: 'smtp.test',
        SMTP_USER: 'seed-test-user',
        SMTP_PASS: 'seed-test-pass',
    };
    const seed = (args: string[], env: Record<string, string>) =>
        run(process.execPath, ['--import', 'tsx', 'src/scripts/seed.ts', ...args], {
            env: { ...baseEnv, ...env },
            timeout: 30_000,
        }).then(
            (done) => ({ code: 0, out: `${done.stdout}${done.stderr}` }),
            (err: { code: number; stdout: string; stderr: string }) => ({
                code: err.code,
                out: `${err.stdout}${err.stderr}`,
            }),
        );

    it('exits 1 when NODE_ENV is production', async () => {
        const result = await seed([], {
            NODE_ENV: 'production',
            MONGO_URI: 'mongodb://localhost:27017/hollow-hall-never',
        });

        expect(result.code).toBe(1);
        expect(result.out).toContain('Refusing to seed');
    });

    it('exits 1 on --reset against a remote host, without connecting', async () => {
        const result = await seed(['--reset'], {
            NODE_ENV: 'development',
            MONGO_URI: 'mongodb://admin:SENTINEL_PASSWORD@db.example.com:27017/hollow-hall',
        });

        expect(result.code).toBe(1);
        expect(result.out).toContain('Refusing --reset');
        expect(result.out).not.toContain('SENTINEL_PASSWORD');
        expect(result.out).not.toContain('MongoDB connected');
    });

    it.each(['development', 'test'])(
        'exits 1 on a plain seed against a remote host (NODE_ENV=%s), without connecting',
        async (nodeEnv) => {
            const result = await seed([], {
                NODE_ENV: nodeEnv,
                MONGO_URI: 'mongodb://admin:***@db.example.com:27017/hollow-hall',
            });

            expect(result.code).toBe(1);
            expect(result.out).toContain('Refusing to seed');
            expect(result.out).not.toContain('SENTINEL_PASSWORD');
            expect(result.out).not.toContain('MongoDB connected');
        },
    );
});
