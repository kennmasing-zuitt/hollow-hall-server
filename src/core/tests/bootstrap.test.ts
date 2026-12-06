import { createServer, type Server } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkDatabaseReady, type ReadinessProbe } from '../db/readiness.js';
import { startServer, type BootDeps } from '../loaders/bootstrap.js';
import startExpress from '../loaders/startExpress.js';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../tests/logCapture.js';

let logs: LogCapture;
beforeEach(() => {
    logs = captureLogs();
});
afterEach(() => {
    logs.restore();
});

const primary = { setName: 'rs0', isWritablePrimary: true };
const readyProbe = (change: Partial<ReadinessProbe> = {}): ReadinessProbe => ({
    hello: async () => primary,
    pendingMigrations: async () => [],
    indexProblems: async () => [],
    ...change,
});

// All steps fake. `listen` gives a server object that is never really started.
function setup(change: Partial<BootDeps> = {}) {
    const fakeServer = createServer();
    const calls = {
        connect: vi.fn(async () => {}),
        checkReady: vi.fn(() => checkDatabaseReady(readyProbe())),
        listen: vi.fn(async () => fakeServer),
        disconnect: vi.fn(async () => {}),
        exit: vi.fn(),
    };
    return { fakeServer, calls, deps: { ...calls, ...change } satisfies BootDeps };
}

describe('startServer', () => {
    it('connects, checks, then listens', async () => {
        const order: string[] = [];
        const { deps, fakeServer, calls } = setup();
        calls.connect.mockImplementation(async () => void order.push('connect'));
        calls.checkReady.mockImplementation(async () => void order.push('checkReady'));
        calls.listen.mockImplementation(async () => (order.push('listen'), fakeServer));

        const server = await startServer(deps);

        expect(server).toBe(fakeServer);
        expect(order).toEqual(['connect', 'checkReady', 'listen']);
        expect(calls.exit).not.toHaveBeenCalled();
        expect(calls.disconnect).not.toHaveBeenCalled();
    });

    it('runs the recovery step after the database check and before it listens', async () => {
        const order: string[] = [];
        const recover = vi.fn(async () => void order.push('recover'));
        const { deps, fakeServer, calls } = setup({ recover });
        calls.connect.mockImplementation(async () => void order.push('connect'));
        calls.checkReady.mockImplementation(async () => void order.push('checkReady'));
        calls.listen.mockImplementation(async () => (order.push('listen'), fakeServer));

        const server = await startServer(deps);

        expect(server).toBe(fakeServer);
        expect(order).toEqual(['connect', 'checkReady', 'recover', 'listen']);
    });

    it('exits 1, closes MongoDB and never listens when the recovery step fails', async () => {
        const { deps, calls } = setup({
            recover: vi.fn(async () => {
                throw new Error('failed: SENTINEL_RECOVER_TEXT');
            }),
        });

        const server = await startServer(deps);

        expect(server).toBeUndefined();
        expect(calls.disconnect).toHaveBeenCalledTimes(1);
        expect(calls.exit).toHaveBeenCalledExactlyOnceWith(1);
        expect(calls.listen).not.toHaveBeenCalled();
        expect(logs.text()).toContain('Start-up recovery failed');
        expectNoSentinels(logs.text(), ['SENTINEL_RECOVER_TEXT']);
    });

    it('does not run the recovery step when the database is not ready', async () => {
        const recover = vi.fn(async () => {});
        const { deps } = setup({
            recover,
            checkReady: () =>
                checkDatabaseReady(
                    readyProbe({ pendingMigrations: async () => ['0002-more-indexes.js'] }),
                ),
        });

        await startServer(deps);

        expect(recover).not.toHaveBeenCalled();
    });

    it('exits 1 and never listens when the connection fails', async () => {
        const { deps, calls } = setup({
            connect: vi.fn(async () => {
                throw new Error('failed: mongodb://admin:SENTINEL_DB_PASSWORD@db.example.com/x');
            }),
        });

        const server = await startServer(deps);

        expect(server).toBeUndefined();
        expect(calls.exit).toHaveBeenCalledExactlyOnceWith(1);
        expect(calls.checkReady).not.toHaveBeenCalled();
        expect(calls.listen).not.toHaveBeenCalled();
        expect(calls.disconnect).not.toHaveBeenCalled(); // nothing was opened
        // The error text (with the password) never reaches the log
        expect(logs.text()).toContain('MongoDB connection failed');
        expectNoSentinels(logs.text(), ['SENTINEL_DB_PASSWORD', 'db.example.com']);
    });

    it('exits 1, closes MongoDB and never listens while a migration is pending', async () => {
        const { deps, calls } = setup({
            checkReady: () =>
                checkDatabaseReady(
                    readyProbe({ pendingMigrations: async () => ['0002-more-indexes.js'] }),
                ),
        });

        const server = await startServer(deps);

        expect(server).toBeUndefined();
        expect(calls.disconnect).toHaveBeenCalledTimes(1);
        expect(calls.exit).toHaveBeenCalledExactlyOnceWith(1);
        expect(calls.listen).not.toHaveBeenCalled();
        // The log says what to fix
        expect(logs.text()).toContain('pending migration 0002-more-indexes.js');
    });

    it('exits 1 when a required index is missing', async () => {
        const { deps, calls } = setup({
            checkReady: () =>
                checkDatabaseReady(
                    readyProbe({ indexProblems: async () => ['missing index bookings.ref_1'] }),
                ),
        });

        await startServer(deps);

        expect(calls.exit).toHaveBeenCalledExactlyOnceWith(1);
        expect(calls.listen).not.toHaveBeenCalled();
        expect(logs.text()).toContain('missing index bookings.ref_1');
    });

    it('exits 1 on a standalone MongoDB (no replica set), without asking more', async () => {
        const pendingMigrations = vi.fn(async () => []);
        const { deps, calls } = setup({
            checkReady: () =>
                checkDatabaseReady(readyProbe({ hello: async () => ({}), pendingMigrations })),
        });

        await startServer(deps);

        expect(calls.exit).toHaveBeenCalledExactlyOnceWith(1);
        expect(calls.disconnect).toHaveBeenCalledTimes(1);
        expect(calls.listen).not.toHaveBeenCalled();
        expect(pendingMigrations).not.toHaveBeenCalled();
        expect(logs.text()).toContain('not a replica set');
    });

    it('exits 1 when MongoDB has no writable primary', async () => {
        const { deps, calls } = setup({
            checkReady: () =>
                checkDatabaseReady(
                    readyProbe({
                        hello: async () => ({ setName: 'rs0', isWritablePrimary: false }),
                    }),
                ),
        });

        await startServer(deps);

        expect(calls.exit).toHaveBeenCalledExactlyOnceWith(1);
        expect(calls.listen).not.toHaveBeenCalled();
    });

    it('closes MongoDB and exits 1 when the port is taken (EADDRINUSE)', async () => {
        // A real server holds the port, then the real startExpress tries it
        const holder = createTcpServer();
        await new Promise<void>((resolve) => holder.listen(0, resolve));
        const port = (holder.address() as { port: number }).port;
        try {
            const { deps, calls } = setup({ listen: () => startExpress(port) });

            const server = await startServer(deps);

            expect(server).toBeUndefined();
            expect(calls.disconnect).toHaveBeenCalledTimes(1);
            expect(calls.exit).toHaveBeenCalledExactlyOnceWith(1);
            expect(logs.text()).toContain('Server failed to start');
            expect(logs.text()).toContain('EADDRINUSE');
        } finally {
            await new Promise((resolve) => holder.close(resolve));
        }
    });

    it('still exits 1 when closing MongoDB fails too', async () => {
        const { deps, calls } = setup({
            listen: async () => {
                throw new Error('cannot listen');
            },
            disconnect: vi.fn(async () => {
                throw new Error('cannot close');
            }),
        });

        await startServer(deps);

        expect(calls.exit).toHaveBeenCalledExactlyOnceWith(1);
        expect(logs.text()).toContain('MongoDB disconnect failed');
    });

    it('starts for real on a ready database: the shared test database', async () => {
        // The default probe asks the live connection: replica set, changelog, indexes
        const { deps, calls } = setup({
            checkReady: () => checkDatabaseReady(),
            listen: () => startExpress(0),
        });

        const server = (await startServer(deps)) as Server;
        try {
            const res = await request(server).get('/health');
            expect(res.status).toBe(200);
            expect(res.body).toEqual({ status: 'ok' });
            expect(calls.exit).not.toHaveBeenCalled();
        } finally {
            await new Promise((resolve) => server.close(resolve));
        }
    });
});
