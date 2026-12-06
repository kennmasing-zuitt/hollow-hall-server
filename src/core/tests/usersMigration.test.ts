import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { env } from '../config/env.js';
import { MIGRATIONS_DIR } from '../db/migrationStatus.js';
import { migrateUp } from '../../tests/migrate.js';
import { assertSafeTestTarget, uniqueTestDbName, withDatabase } from '../../tests/testTarget.js';

type Db = mongoose.mongo.Db;
interface Migration {
    up(db: Db): Promise<void>;
    down(db: Db): Promise<void>;
}

// 0003 moves `User` (name, password, roles) to `users` (firstName, lastName, passwordHash, role).
// It runs here on its own scratch database, called directly, with data that needs converting.
const uri = withDatabase(env.MONGO_URI, uniqueTestDbName(process.pid, Date.now() + 2));
let conn: mongoose.Connection;
let db: Db;
let migration: Migration;

const hash = (n: number) => `$2b$10$hash${n}`;
const oldUser = (over: Record<string, unknown>) => ({
    name: 'Ana Reyes',
    email: 'ana@example.com',
    password: hash(1),
    roles: [{ key: 'user' }],
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-02T00:00:00Z'),
    __v: 0,
    ...over,
});

beforeEach(async () => {
    if (!conn) {
        conn = await mongoose.createConnection(uri).asPromise();
        const hello = await conn.db?.admin().command({ hello: 1 });
        assertSafeTestTarget({
            nodeEnv: env.NODE_ENV,
            uri,
            dbName: conn.name,
            hello: hello ?? {},
        });
        db = conn.db!;
        // 0001 and 0002 only: the indexes (users.email unique) 0003 relies on
        migration = (await import(
            pathToFileURL(join(MIGRATIONS_DIR, '0003-users-collection.js')).href
        )) as Migration;
    }
    await db.dropDatabase();
    await migrateUp(uri); // runs 0001-0003 on an empty database: 0003 is a no-op there
    await db.collection('changelog').deleteMany({});
});

afterAll(async () => {
    await conn?.dropDatabase();
    await conn?.close();
});

describe('migration 0003 up', () => {
    it('does nothing on a database without `User`', async () => {
        await migration.up(db);

        expect(await db.collection('users').countDocuments()).toBe(0);
    });

    it('converts each user, keeps the _id, and drops `User`', async () => {
        const admin = await db.collection('User').insertOne(
            oldUser({
                name: 'Maria  Clara de la Cruz',
                email: 'admin@example.com',
                roles: [{ key: 'appAdmin' }, { key: 'user' }],
            }),
        );
        const ana = await db.collection('User').insertOne(oldUser({}));

        await migration.up(db);

        const users = await db.collection('users').find({}).sort({ email: 1 }).toArray();
        expect(users).toEqual([
            {
                _id: admin.insertedId,
                firstName: 'Maria Clara de la',
                lastName: 'Cruz',
                email: 'admin@example.com',
                passwordHash: hash(1),
                role: 'admin',
                createdAt: new Date('2026-12-01T00:00:00Z'),
                updatedAt: new Date('2026-12-02T00:00:00Z'),
            },
            {
                _id: ana.insertedId,
                firstName: 'Ana',
                lastName: 'Reyes',
                email: 'ana@example.com',
                passwordHash: hash(1),
                role: 'customer',
                createdAt: new Date('2026-12-01T00:00:00Z'),
                updatedAt: new Date('2026-12-02T00:00:00Z'),
            },
        ]);
        expect(await db.listCollections({ name: 'User' }).toArray()).toHaveLength(0);
    });

    it('stops on a one-word name, lists the ids, and changes nothing', async () => {
        const good = await db.collection('User').insertOne(oldUser({}));
        const bad = await db
            .collection('User')
            .insertOne(oldUser({ name: 'Madonna', email: 'm@example.com' }));

        const attempt = migration.up(db);

        await expect(attempt).rejects.toThrow(String(bad.insertedId));
        await expect(attempt).rejects.not.toThrow(String(good.insertedId));
        expect(await db.collection('users').countDocuments()).toBe(0);
        expect(await db.collection('User').countDocuments()).toBe(2);
    });

    it('a second run after a half-finished one copies nothing twice', async () => {
        const ana = await db.collection('User').insertOne(oldUser({}));
        // As if a first run copied the user and stopped before dropping `User`
        await db.collection('users').insertOne({
            _id: ana.insertedId,
            firstName: 'Ana',
            lastName: 'Reyes',
            email: 'ana@example.com',
            passwordHash: hash(1),
            role: 'customer',
        });

        await migration.up(db);

        expect(await db.collection('users').countDocuments()).toBe(1);
        expect(await db.listCollections({ name: 'User' }).toArray()).toHaveLength(0);
    });
});

describe('migration 0003 down', () => {
    it('copies users back to `User` in the old shape and empties `users`', async () => {
        const admin = await db.collection('users').insertOne({
            firstName: 'Ana',
            lastName: 'Reyes',
            email: 'ana@example.com',
            passwordHash: hash(2),
            mobile: '+639175550142',
            role: 'admin',
            createdAt: new Date('2026-12-01T00:00:00Z'),
            updatedAt: new Date('2026-12-02T00:00:00Z'),
        });

        await migration.down(db);

        expect(await db.collection('User').findOne({})).toEqual({
            _id: admin.insertedId,
            name: 'Ana Reyes',
            email: 'ana@example.com',
            password: hash(2),
            roles: [{ key: 'appAdmin' }, { key: 'user' }],
            createdAt: new Date('2026-12-01T00:00:00Z'),
            updatedAt: new Date('2026-12-02T00:00:00Z'),
            __v: 0,
        });
        expect(await db.collection('users').countDocuments()).toBe(0);
        // the unique email index of 0001 is still there
        const names = (await db.collection('users').indexes()).map((i) => i.name);
        expect(names).toContain('email_1');
    });

    it('up after down gives back the same users', async () => {
        await db.collection('users').insertOne({
            firstName: 'Ana',
            lastName: 'Reyes',
            email: 'ana@example.com',
            passwordHash: hash(3),
            role: 'customer',
            createdAt: new Date('2026-12-01T00:00:00Z'),
            updatedAt: new Date('2026-12-02T00:00:00Z'),
        });
        const before = await db.collection('users').find({}).toArray();

        await migration.down(db);
        await migration.up(db);

        expect(await db.collection('users').find({}).toArray()).toEqual(before);
    });
});
