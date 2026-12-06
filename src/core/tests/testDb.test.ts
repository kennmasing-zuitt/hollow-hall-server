import { describe, expect, it } from 'vitest';
import {
    TEST_DB_NAME,
    assertSafeTestTarget,
    assertSafeTestUri,
    dbNameOf,
    uniqueTestDbName,
    withDatabase,
    type TestTarget,
} from '../../tests/testTarget.js';

const rs0 = { setName: 'rs0', isWritablePrimary: true };
const good: TestTarget = {
    nodeEnv: 'test',
    uri: 'mongodb://localhost:27017/hollow-hall-test-abc?replicaSet=rs0',
    dbName: 'hollow-hall-test-abc',
    hello: rs0,
};
const refused = (change: Partial<TestTarget>, text: RegExp) =>
    expect(() => assertSafeTestTarget({ ...good, ...change })).toThrow(text);

describe('assertSafeTestTarget', () => {
    it('accepts a local replica set and a hollow-hall-test name', () => {
        expect(() => assertSafeTestTarget(good)).not.toThrow();
        expect(() => assertSafeTestTarget({ ...good, dbName: 'hollow-hall-test' })).not.toThrow();
        expect(() =>
            assertSafeTestTarget({ ...good, uri: 'mongodb://127.0.0.1:27018/x?replicaSet=rs0' }),
        ).not.toThrow();
        expect(() =>
            assertSafeTestTarget({ ...good, uri: 'mongodb://[::1]:27017/x?replicaSet=rs0' }),
        ).not.toThrow();
    });

    it('refuses a NODE_ENV that is not test', () => {
        refused({ nodeEnv: 'development' }, /NODE_ENV/);
        refused({ nodeEnv: 'production' }, /NODE_ENV/);
    });

    it('refuses a remote host, also one that only starts with localhost', () => {
        refused({ uri: 'mongodb://db.example.com:27017/hollow-hall-test' }, /not local/);
        refused({ uri: 'mongodb://localhost.evil.com/hollow-hall-test' }, /not local/);
        refused({ uri: 'mongodb://localhost@evil.com/hollow-hall-test' }, /not local/);
        refused({ uri: 'mongodb+srv://cluster.example.net/hollow-hall-test' }, /not local/);
        refused({ uri: 'mongodb://localhost,db.example.com/hollow-hall-test' }, /not local/);
    });

    it('refuses real names and names that only contain "test"', () => {
        refused({ dbName: 'hollow-hall' }, /does not match/);
        refused({ dbName: 'hollow-hall-verify' }, /does not match/);
        refused({ dbName: 'my-test-prod' }, /does not match/);
        refused({ dbName: 'hollow-hall-test-ABC' }, /does not match/);
        refused({ dbName: 'hollow-hall-test-a-b' }, /does not match/);
        refused({ dbName: 'hollow-hall-testing' }, /does not match/);
    });

    it('refuses a standalone server or a server without a primary', () => {
        refused({ hello: {} }, /replica set primary/);
        refused({ hello: { isWritablePrimary: true } }, /replica set primary/);
        refused({ hello: { setName: 'rs0', isWritablePrimary: false } }, /replica set primary/);
    });

    it('never puts the URI (it can hold a password) in the message', () => {
        const uri = 'mongodb://admin:SENTINEL_PASSWORD@db.example.com/hollow-hall';
        try {
            assertSafeTestTarget({ ...good, uri, dbName: 'hollow-hall' });
        } catch (err) {
            expect(String((err as Error).message)).not.toContain('SENTINEL_PASSWORD');
            return;
        }
        throw new Error('expected a refusal');
    });
});

describe('assertSafeTestUri (before any connection)', () => {
    it('refuses a remote host or a real name from the URI alone', () => {
        const nodeEnv = 'test';
        expect(() =>
            assertSafeTestUri({ nodeEnv, uri: 'mongodb://db.example.com/hollow-hall-test' }),
        ).toThrow(/not local/);
        expect(() =>
            assertSafeTestUri({ nodeEnv, uri: 'mongodb://localhost:27017/hollow-hall' }),
        ).toThrow(/does not match/);
        expect(() => assertSafeTestUri({ nodeEnv, uri: 'mongodb://localhost:27017' })).toThrow(
            /does not match/,
        );
        expect(() => assertSafeTestUri({ nodeEnv: 'production', uri: good.uri })).toThrow(
            /NODE_ENV/,
        );
        expect(() => assertSafeTestUri({ nodeEnv, uri: good.uri })).not.toThrow();
    });

    it('reads the database name from a URI', () => {
        expect(dbNameOf('mongodb://u:p@localhost:27017/abc?replicaSet=rs0')).toBe('abc');
        expect(dbNameOf('mongodb://localhost:27017/')).toBe('');
        expect(dbNameOf('mongodb://localhost:27017?replicaSet=rs0')).toBe('');
    });
});

describe('test database names', () => {
    it('makes a different name for each run, and it passes the guard pattern', () => {
        const a = uniqueTestDbName(100, 1_000);
        const b = uniqueTestDbName(101, 1_000);
        const c = uniqueTestDbName(100, 2_000);

        expect(new Set([a, b, c]).size).toBe(3);
        for (const name of [a, b, c]) expect(name).toMatch(TEST_DB_NAME);
    });

    it('swaps only the database name in a URI', () => {
        expect(withDatabase('mongodb://localhost:27017/a?replicaSet=rs0', 'b')).toBe(
            'mongodb://localhost:27017/b?replicaSet=rs0',
        );
        expect(withDatabase('mongodb://u:p@localhost:27017?replicaSet=rs0', 'b')).toBe(
            'mongodb://u:p@localhost:27017/b?replicaSet=rs0',
        );
        expect(withDatabase('mongodb://localhost:27017/', 'b')).toBe('mongodb://localhost:27017/b');
        expect(() => withDatabase('http://localhost', 'b')).toThrow();
    });
});
