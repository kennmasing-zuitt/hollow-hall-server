import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../config/env.js';
import { MIGRATIONS_DIR, indexProblems, pendingMigrations } from '../db/migrationStatus.js';
import { REQUIRED_INDEXES } from '../db/requiredIndexes.js';
import { migrateDown, migrateStatus, migrateUp } from '../../tests/migrate.js';
import { assertSafeTestTarget, withDatabase } from '../../tests/testTarget.js';

// Disposable databases for this file only: the shared test database is already migrated.
const suffix = Math.random().toString(36).slice(2, 8);
const uriFor = (part: string) => withDatabase(env.MONGO_URI, `hollow-hall-test-${part}${suffix}`);
const upUri = uriFor('migup');
const downUri = uriFor('migdown');
const dirUri = uriFor('migdir');

const MIGRATION_FILES = [
    '0001-required-indexes.js',
    '0002-sessions-indexes.js',
    '0003-users-collection.js',
    '0004-password-resets-user-index.js',
    '0005-events-indexes.js',
    '0006-holds-bookings-indexes.js',
    '0007-enquiries-indexes.js',
    '0008-payments-indexes.js',
    '0009-events-rescheduled-at.js',
];

const connections: mongoose.Connection[] = [];
async function open(uri: string): Promise<mongoose.mongo.Db> {
    const conn = await mongoose.createConnection(uri).asPromise();
    connections.push(conn);
    const hello = await conn.db?.admin().command({ hello: 1 });
    // The same guard as the shared database: nothing here may touch another database
    assertSafeTestTarget({ nodeEnv: env.NODE_ENV, uri, dbName: conn.name, hello: hello ?? {} });
    if (!conn.db) throw new Error('not connected');
    return conn.db;
}

afterAll(async () => {
    for (const conn of connections) {
        await conn.dropDatabase();
        await conn.close();
    }
});

describe('migration files', () => {
    it('are numbered 0001, 0002, ... without gaps (rename a file made by migrate:create)', async () => {
        const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.js')).sort();

        expect(files.length).toBeGreaterThan(0);
        files.forEach((file, index) => {
            expect(file).toMatch(/^\d{4}-[a-z0-9-]+\.js$/);
            expect(Number(file.slice(0, 4))).toBe(index + 1);
        });
    });
});

describe('migrate up', () => {
    let db: mongoose.mongo.Db;
    beforeAll(async () => {
        db = await open(upUri);
    });

    it('lists every migration as pending on an empty database', async () => {
        expect(await pendingMigrations(db)).toEqual(MIGRATION_FILES);
        const status = await migrateStatus(upUri);
        expect(status.map((s) => [s.fileName, s.appliedAt])).toEqual(
            MIGRATION_FILES.map((file) => [file, 'PENDING']),
        );
        expect((await indexProblems(db)).length).toBe(REQUIRED_INDEXES.length);
    });

    it('applies it, writes the changelog, and a second run does nothing', async () => {
        expect(await migrateUp(upUri)).toEqual(MIGRATION_FILES);

        const changelog = await db.collection('changelog').find({}).toArray();
        expect(changelog.map((c) => c.fileName)).toEqual(MIGRATION_FILES);
        expect(changelog[0]?.appliedAt).toBeInstanceOf(Date);
        expect(await pendingMigrations(db)).toEqual([]);

        expect(await migrateUp(upUri)).toEqual([]);
        expect(await db.collection('changelog').countDocuments()).toBe(MIGRATION_FILES.length);
    });

    it('creates every required index with its options, and nothing else', async () => {
        expect(await indexProblems(db)).toEqual([]);

        // The frozen migration and the registry agree: no required index is missing and no
        // other index (besides _id) was made in these collections.
        for (const collection of new Set(REQUIRED_INDEXES.map((i) => i.collection))) {
            const names = (await db.collection(collection).listIndexes().toArray())
                .map((i) => i.name as string)
                .filter((name) => name !== '_id_')
                .sort();
            const wanted = REQUIRED_INDEXES.filter((i) => i.collection === collection)
                .map((i) => i.name)
                .sort();
            expect(names).toEqual(wanted);
        }
    });

    it('reports an index that exists with other options', async () => {
        const payments = db.collection('payments');
        await payments.dropIndex('holdId_1');
        await payments.createIndex({ holdId: 1 }, { name: 'holdId_1', unique: true });

        expect(await indexProblems(db)).toEqual(['index payments.holdId_1 differs (partial)']);

        // put it back
        await payments.dropIndex('holdId_1');
        await payments.createIndex(
            { holdId: 1 },
            { name: 'holdId_1', unique: true, partialFilterExpression: { status: 'processing' } },
        );
        expect(await indexProblems(db)).toEqual([]);
    });

    it('rejects a second booking with the same ref (E11000)', async () => {
        const bookings = db.collection('bookings');
        await bookings.insertOne({ ref: 'HHB-261206-0001' });

        await expect(bookings.insertOne({ ref: 'HHB-261206-0001' })).rejects.toMatchObject({
            code: 11000,
        });
    });

    it('allows one booking per hold and per payment, and many without them (rule 3, 4)', async () => {
        const bookings = db.collection('bookings');
        const holdId = new mongoose.Types.ObjectId();
        const paymentId = new mongoose.Types.ObjectId();
        await bookings.insertOne({ ref: 'HHB-261206-0010', holdId, paymentId });

        await expect(bookings.insertOne({ ref: 'HHB-261206-0011', holdId })).rejects.toMatchObject({
            code: 11000,
        });
        await expect(
            bookings.insertOne({ ref: 'HHB-261206-0012', paymentId }),
        ).rejects.toMatchObject({ code: 11000 });
        // Imported bookings can leave both out
        await bookings.insertOne({ ref: 'HHB-261206-0013' });
        await bookings.insertOne({ ref: 'HHB-261206-0014' });
    });

    it('rejects a second hold with the same (user, idempotency key), and allows holds without a key (EBS-60)', async () => {
        const holds = db.collection('holds');
        const userId = new mongoose.Types.ObjectId();
        await holds.insertOne({ userId, idempotencyKey: 'key-1' });

        await expect(holds.insertOne({ userId, idempotencyKey: 'key-1' })).rejects.toMatchObject({
            code: 11000,
        });
        // Another user may use the same key, and holds without a key never collide
        await holds.insertOne({ userId: new mongoose.Types.ObjectId(), idempotencyKey: 'key-1' });
        await holds.insertOne({ userId });
        await holds.insertOne({ userId });
    });

    it('gives bookings and payments no TTL index: they are never deleted (EBS-60)', async () => {
        for (const collection of ['bookings', 'payments']) {
            const indexes = await db.collection(collection).listIndexes().toArray();
            expect(indexes.filter((index) => 'expireAfterSeconds' in index)).toEqual([]);
        }
    });

    it('uses the user + createdAt index for "my bookings" (EBS-60)', async () => {
        const bookings = db.collection('bookings');
        const userId = new mongoose.Types.ObjectId();
        await bookings.insertMany(
            Array.from({ length: 20 }, (_, i) => ({
                ref: `HHB-261206-1${String(i).padStart(3, '0')}`,
                userId: i % 2 ? userId : new mongoose.Types.ObjectId(),
                createdAt: new Date(Date.now() - i * 60_000),
            })),
        );

        const plan = await bookings
            .find({ userId })
            .sort({ createdAt: -1 })
            .explain('queryPlanner');

        const text = JSON.stringify(plan.queryPlanner.winningPlan);
        expect(text).toContain('userId_1_createdAt_-1');
        expect(text).not.toContain('COLLSCAN');
        expect(text).not.toContain('"stage":"SORT"');
    });

    it('lets exactly one of two competing processing payments win (rule 6)', async () => {
        const payments = db.collection('payments');
        const holdId = new mongoose.Types.ObjectId();
        const attempt = (ref: string) => payments.insertOne({ ref, holdId, status: 'processing' });

        const results = await Promise.allSettled([
            attempt('HHP-261206-0001'),
            attempt('HHP-261206-0002'),
        ]);

        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        const lost = results.find((r) => r.status === 'rejected');
        expect((lost as PromiseRejectedResult).reason).toMatchObject({ code: 11000 });
        // A finished attempt does not block a new one
        await payments.insertOne({ ref: 'HHP-261206-0003', holdId, status: 'failed' });
        await payments.insertOne({ ref: 'HHP-261206-0004', holdId, status: 'failed' });
    });

    it('rejects a second user with the same email', async () => {
        const users = db.collection('users');
        await users.insertOne({ email: 'a@example.com' });

        await expect(users.insertOne({ email: 'a@example.com' })).rejects.toMatchObject({
            code: 11000,
        });
    });

    it('uses the status + expiresAt index for the hold-expiry query', async () => {
        const holds = db.collection('holds');
        await holds.insertMany(
            Array.from({ length: 20 }, (_, i) => ({
                status: i % 2 ? 'active' : 'paid',
                expiresAt: new Date(Date.now() + i * 60_000),
            })),
        );

        const plan = await holds
            .find({ status: 'active', expiresAt: { $lte: new Date() } })
            .explain('queryPlanner');

        const text = JSON.stringify(plan.queryPlanner.winningPlan);
        expect(text).toContain('IXSCAN');
        expect(text).toContain('status_1_expiresAt_1');
        expect(text).not.toContain('COLLSCAN');
    });
});

describe('migrate down', () => {
    it('removes the indexes and the changelog entry', async () => {
        const db = await open(downUri);
        await migrateUp(downUri);
        expect(await indexProblems(db)).toEqual([]);

        // migrate-mongo reverts one migration per call, the latest first
        expect(await migrateDown(downUri)).toEqual(['0009-events-rescheduled-at.js']);
        expect(await migrateDown(downUri)).toEqual(['0008-payments-indexes.js']);
        expect(await migrateDown(downUri)).toEqual(['0007-enquiries-indexes.js']);
        expect(await migrateDown(downUri)).toEqual(['0006-holds-bookings-indexes.js']);
        expect(await migrateDown(downUri)).toEqual(['0005-events-indexes.js']);
        expect(await migrateDown(downUri)).toEqual(['0004-password-resets-user-index.js']);
        expect(await migrateDown(downUri)).toEqual(['0003-users-collection.js']);
        expect(await migrateDown(downUri)).toEqual(['0002-sessions-indexes.js']);
        expect(await migrateDown(downUri)).toEqual(['0001-required-indexes.js']);

        expect((await indexProblems(db)).length).toBe(REQUIRED_INDEXES.length);
        expect(await db.collection('changelog').countDocuments()).toBe(0);
        expect(await pendingMigrations(db)).toEqual(MIGRATION_FILES);
    });
});

describe('migration 0006', () => {
    it('runs down and up again without error (EBS-60)', async () => {
        const uri = uriFor('mig6');
        const db = await open(uri);
        await migrateUp(uri);

        // 0009, 0008 and 0007 come after it: take them down first, so 0006 runs down and up
        expect(await migrateDown(uri)).toEqual(['0009-events-rescheduled-at.js']);
        expect(await migrateDown(uri)).toEqual(['0008-payments-indexes.js']);
        expect(await migrateDown(uri)).toEqual(['0007-enquiries-indexes.js']);
        expect(await migrateDown(uri)).toEqual(['0006-holds-bookings-indexes.js']);
        const problems = await indexProblems(db);
        // five indexes of 0006, the two of 0007 and the four of 0008
        expect(problems).toHaveLength(11);
        expect(problems.every((p) => p.startsWith('missing index'))).toBe(true);
        // Down again on a database where the indexes are already gone is not an error
        await db.collection('changelog').insertOne({
            fileName: '0006-holds-bookings-indexes.js',
            appliedAt: new Date(),
        });
        expect(await migrateDown(uri)).toEqual(['0006-holds-bookings-indexes.js']);

        expect(await migrateUp(uri)).toEqual([
            '0006-holds-bookings-indexes.js',
            '0007-enquiries-indexes.js',
            '0008-payments-indexes.js',
            '0009-events-rescheduled-at.js',
        ]);
        expect(await indexProblems(db)).toEqual([]);
    });
});

describe('migration 0007', () => {
    it('runs down and up again without error, and down twice is not an error (EBS-68)', async () => {
        const uri = uriFor('mig7');
        const db = await open(uri);
        await migrateUp(uri);

        expect(await migrateDown(uri)).toEqual(['0009-events-rescheduled-at.js']);
        expect(await migrateDown(uri)).toEqual(['0008-payments-indexes.js']);
        expect(await migrateDown(uri)).toEqual(['0007-enquiries-indexes.js']);
        const problems = await indexProblems(db);
        // the two of 0007 and the four of 0008
        expect(problems).toHaveLength(6);
        expect(problems.every((p) => p.startsWith('missing index'))).toBe(true);
        await db.collection('changelog').insertOne({
            fileName: '0007-enquiries-indexes.js',
            appliedAt: new Date(),
        });
        expect(await migrateDown(uri)).toEqual(['0007-enquiries-indexes.js']);

        expect(await migrateUp(uri)).toEqual([
            '0007-enquiries-indexes.js',
            '0008-payments-indexes.js',
            '0009-events-rescheduled-at.js',
        ]);
        expect(await indexProblems(db)).toEqual([]);
    });
});

describe('migration 0008', () => {
    it('runs down and up again, down twice is not an error, and has no TTL (EBS-63)', async () => {
        const uri = uriFor('mig8');
        const db = await open(uri);
        await migrateUp(uri);
        const payments = db.collection('payments');
        const names = async (): Promise<string[]> =>
            (await payments.indexes()).map((index) => String(index.name));
        expect(await names()).toEqual(
            expect.arrayContaining([
                'holdId_1_createdAt_-1',
                'provider_1_providerPaymentId_1',
                'userId_1_idempotencyKey_1',
                'status_1_updatedAt_1',
            ]),
        );
        // Payments are never deleted: no index of the collection expires documents
        expect(
            (await payments.indexes()).filter((i) => i.expireAfterSeconds !== undefined),
        ).toEqual([]);

        expect(await migrateDown(uri)).toEqual(['0009-events-rescheduled-at.js']);
        expect(await migrateDown(uri)).toEqual(['0008-payments-indexes.js']);
        const problems = await indexProblems(db);
        expect(problems).toHaveLength(4);
        expect(problems.every((p) => p.startsWith('missing index'))).toBe(true);
        await db.collection('changelog').insertOne({
            fileName: '0008-payments-indexes.js',
            appliedAt: new Date(),
        });
        expect(await migrateDown(uri)).toEqual(['0008-payments-indexes.js']);

        expect(await migrateUp(uri)).toEqual([
            '0008-payments-indexes.js',
            '0009-events-rescheduled-at.js',
        ]);
        expect(await indexProblems(db)).toEqual([]);
    });
});

describe('migration 0009', () => {
    it('changes no data and no index, up or down (EBS-105)', async () => {
        const uri = uriFor('mig9');
        const db = await open(uri);
        await migrateUp(uri);
        await db.collection('events').insertOne({ title: 'Kept', startsAt: new Date() });
        const indexesBefore = JSON.stringify(await db.collection('events').indexes());

        expect(await migrateDown(uri)).toEqual(['0009-events-rescheduled-at.js']);
        expect(await migrateUp(uri)).toEqual(['0009-events-rescheduled-at.js']);

        expect(await db.collection('events').countDocuments()).toBe(1);
        expect(JSON.stringify(await db.collection('events').indexes())).toBe(indexesBefore);
        expect(await indexProblems(db)).toEqual([]);
    });
});

describe('a migration folder with a new file', () => {
    it('finds the file the changelog does not list', async () => {
        const db = await open(dirUri);
        const dir = await mkdtemp(join(tmpdir(), 'hh-migrations-'));
        try {
            const body = (name: string) =>
                `module.exports = { async up(db) { await db.collection('${name}').insertOne({ ok: 1 }); }, async down() {} };\n`;
            await writeFile(join(dir, '0001-first.js'), body('first'));
            await writeFile(join(dir, '0002-second.js'), body('second'));

            expect(await pendingMigrations(db, dir)).toEqual(['0001-first.js', '0002-second.js']);
            expect(await migrateUp(dirUri, dir)).toEqual(['0001-first.js', '0002-second.js']);
            expect(await pendingMigrations(db, dir)).toEqual([]);

            await writeFile(join(dir, '0003-third.js'), body('third'));
            await writeFile(join(dir, 'notes.txt'), 'not a migration');
            expect(await pendingMigrations(db, dir)).toEqual(['0003-third.js']);

            expect(await migrateUp(dirUri, dir)).toEqual(['0003-third.js']);
            expect(await db.collection('third').countDocuments()).toBe(1);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    it('stops at a failing migration and leaves it pending', async () => {
        const db = await open(uriFor('migfail'));
        const dir = await mkdtemp(join(tmpdir(), 'hh-migrations-'));
        try {
            await writeFile(
                join(dir, '0001-ok.js'),
                'module.exports = { async up() {}, async down() {} };\n',
            );
            await writeFile(
                join(dir, '0002-bad.js'),
                "module.exports = { async up() { throw new Error('nope'); }, async down() {} };\n",
            );

            await expect(migrateUp(uriFor('migfail'), dir)).rejects.toThrow(/0002-bad\.js/);

            expect(await pendingMigrations(db, dir)).toEqual(['0002-bad.js']);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});
