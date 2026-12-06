// Safety checks for the test database. Tests delete data, so every target is checked BEFORE the
// first delete. This file has no imports from the app, because vitest.config.ts uses it too.

// hollow-hall-test, or hollow-hall-test-<lowercase letters and digits>. Never a name that only
// contains "test" (my-test-prod), and never hollow-hall or hollow-hall-verify.
export const TEST_DB_NAME = /^hollow-hall-test(-[a-z0-9]+)?$/;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

export interface TestTargetHello {
    setName?: string;
    isWritablePrimary?: boolean;
}

export interface TestTarget {
    nodeEnv: string;
    uri: string;
    dbName: string;
    hello: TestTargetHello;
}

function hostsOf(uri: string): string[] {
    const match = /^mongodb:\/\/(?:[^/?]*@)?([^/?]+)/.exec(uri);
    if (!match?.[1]) return [];
    return match[1].split(',').map((host) => {
        const bracketed = /^\[([^\]]+)\]/.exec(host);
        return (bracketed?.[1] ?? host.replace(/:\d+$/, '')).toLowerCase();
    });
}

// The database name in a URI ('' when there is none).
export function dbNameOf(uri: string): string {
    return /^mongodb:\/\/[^/?]+\/([^?]*)/.exec(uri)?.[1] ?? '';
}

// The checks that need no connection: NODE_ENV, host and database name. Run them BEFORE
// connecting, so a wrong URI is never contacted. The messages never hold the URI (it can hold
// a password).
export function assertSafeTestUri({
    nodeEnv,
    uri,
    dbName = dbNameOf(uri),
}: Pick<TestTarget, 'nodeEnv' | 'uri'> & { dbName?: string }): void {
    const refuse = (why: string): never => {
        throw new Error(`Refusing to run tests: ${why}`);
    };
    if (nodeEnv !== 'test') refuse(`NODE_ENV is "${nodeEnv}", not "test"`);
    const hosts = hostsOf(uri);
    if (hosts.length === 0 || !hosts.every((host) => LOCAL_HOSTS.has(host))) {
        refuse('the database host is not local (localhost, 127.0.0.1 or ::1)');
    }
    if (!TEST_DB_NAME.test(dbName)) {
        refuse(`database "${dbName}" does not match ${TEST_DB_NAME.source}`);
    }
}

// Throws when the target is not a disposable local replica-set test database. Run it with the
// live `hello` answer before the first delete.
export function assertSafeTestTarget(target: TestTarget): void {
    assertSafeTestUri(target);
    const { hello } = target;
    if (!hello.setName || hello.isWritablePrimary !== true) {
        throw new Error(
            'Refusing to run tests: MongoDB is not a replica set primary (transactions need one)',
        );
    }
}

// A name that no other run uses: process id and start time, in base 36.
export function uniqueTestDbName(pid: number = process.pid, now: number = Date.now()): string {
    return `hollow-hall-test-${pid.toString(36)}${now.toString(36)}`;
}

// The same URI with another database name (user, host, port and options are kept).
export function withDatabase(uri: string, dbName: string): string {
    const match = /^(mongodb:\/\/[^/?]+)\/?([^?]*)(\?.*)?$/.exec(uri);
    if (!match) throw new Error('MONGO_URI must be a mongodb:// URI');
    return `${match[1]}/${dbName}${match[3] ?? ''}`;
}
