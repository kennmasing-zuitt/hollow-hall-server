// Tests of createShutdown (src/core/loaders/gracefulShutdown.ts): the order of closing, repeated
// signals, failing cleanup, the timeout, and what reaches the log.
import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createShutdown } from '../loaders/gracefulShutdown.js';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../tests/logCapture.js';

let logs: LogCapture;
beforeEach(() => {
    logs = captureLogs();
});
afterEach(() => {
    logs.restore();
    vi.useRealTimers();
});

type CloseCallback = (err?: Error) => void;

function setup({
    close = (done: CloseCallback) => done(),
    disconnect = async () => {},
    stopJobs,
    timeoutMs,
}: {
    close?: (done: CloseCallback) => void;
    disconnect?: () => Promise<void>;
    stopJobs?: () => Promise<void>;
    timeoutMs?: number;
} = {}) {
    const order: string[] = [];
    const server = {
        close: vi.fn((done?: CloseCallback) => {
            order.push('close');
            setImmediate(() => close(done ?? (() => {})));
            return undefined as unknown as Server;
        }),
    };
    const disconnectFn = vi.fn(async () => {
        order.push('disconnect');
        await disconnect();
    });
    const stopJobsFn = stopJobs
        ? vi.fn(async () => {
              order.push('stopJobs');
              await stopJobs();
          })
        : undefined;
    const exit = vi.fn((code: number) => void order.push(`exit ${code}`));
    const run = createShutdown({
        server,
        stopJobs: stopJobsFn,
        disconnect: disconnectFn,
        exit,
        timeoutMs,
    });
    return { order, server, disconnect: disconnectFn, stopJobs: stopJobsFn, exit, run };
}

describe('createShutdown', () => {
    it('closes HTTP first, then MongoDB, then exits with 0', async () => {
        const { order, run } = setup();

        await run('SIGTERM');

        expect(order).toEqual(['close', 'disconnect', 'exit 0']);
        const text = logs.text();
        expect(text.indexOf('HTTP server closed')).toBeGreaterThan(-1);
        expect(text.indexOf('HTTP server closed')).toBeLessThan(text.indexOf('Shutdown complete'));
    });

    it('stops background jobs after the HTTP server closed and before MongoDB closes', async () => {
        const { order, run } = setup({ stopJobs: async () => {} });

        await run('SIGTERM');

        expect(order).toEqual(['close', 'stopJobs', 'disconnect', 'exit 0']);
    });

    it('waits for a running job: MongoDB closes only after the jobs stopped', async () => {
        let finishJob!: () => void;
        const { order, run, disconnect } = setup({
            stopJobs: () => new Promise<void>((resolve) => (finishJob = resolve)),
        });

        const running = run('SIGTERM');
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(disconnect).not.toHaveBeenCalled();

        finishJob();
        await running;
        expect(order).toEqual(['close', 'stopJobs', 'disconnect', 'exit 0']);
    });

    it('logs a failing job stop, still closes MongoDB and exits 1, without the error text', async () => {
        const { order, run } = setup({
            stopJobs: async () => {
                throw new Error('job stop failed: SENTINEL_JOB_SECRET');
            },
        });

        await run('SIGTERM');

        expect(order).toEqual(['close', 'stopJobs', 'disconnect', 'exit 1']);
        expect(logs.text()).toContain('Background jobs stop failed');
        expectNoSentinels(logs.text(), ['SENTINEL_JOB_SECRET']);
    });

    it('waits for running requests: MongoDB closes only after the server closed', async () => {
        let finishRequests!: CloseCallback;
        const { order, run, disconnect } = setup({
            close: (done) => (finishRequests = done),
        });

        const running = run('SIGINT');
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(disconnect).not.toHaveBeenCalled();

        finishRequests();
        await running;
        expect(order).toEqual(['close', 'disconnect', 'exit 0']);
    });

    it('a second signal only logs: close and disconnect run once', async () => {
        const { run, server, disconnect, exit } = setup();

        await Promise.all([run('SIGTERM'), run('SIGTERM'), run('SIGINT')]);

        expect(server.close).toHaveBeenCalledTimes(1);
        expect(disconnect).toHaveBeenCalledTimes(1);
        expect(exit).toHaveBeenCalledTimes(1);
        expect(logs.lines().filter((l) => l.includes('already shutting down'))).toHaveLength(2);
    });

    it('exits with the code it was given after a crash', async () => {
        const { run, exit } = setup();

        await run('uncaughtException', 1);

        expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    });

    it('logs a failing disconnect, exits 1, and leaves no unhandled rejection', async () => {
        const unhandled = vi.fn();
        process.on('unhandledRejection', unhandled);
        try {
            const { run, exit } = setup({
                disconnect: async () => {
                    throw new Error('close failed: mongodb://u:SENTINEL_DB_PASSWORD@host/x');
                },
            });

            await expect(run('SIGTERM')).resolves.toBeUndefined();
            await new Promise((resolve) => setImmediate(resolve));

            expect(exit).toHaveBeenCalledExactlyOnceWith(1);
            expect(logs.text()).toContain('MongoDB disconnect failed');
            // Secrets in the failure never reach the log (captureLogs gate)
            expectNoSentinels(logs.text(), ['SENTINEL_DB_PASSWORD', 'mongodb://']);
            expect(unhandled).not.toHaveBeenCalled();
        } finally {
            process.off('unhandledRejection', unhandled);
        }
    });

    it('still closes MongoDB and exits 1 when the HTTP close reports an error', async () => {
        const { order, run } = setup({
            close: (done) => done(new Error('close error')),
        });

        await run('SIGTERM');

        expect(order).toEqual(['close', 'disconnect', 'exit 1']);
        expect(logs.text()).toContain('HTTP server close failed');
        expect(logs.text()).not.toContain('HTTP server closed');
    });

    it('treats a server that was not running as closed', async () => {
        const notRunning = Object.assign(new Error('not running'), {
            code: 'ERR_SERVER_NOT_RUNNING',
        });
        const { order, run } = setup({ close: (done) => done(notRunning) });

        await run('SIGTERM');

        expect(order).toEqual(['close', 'disconnect', 'exit 0']);
    });

    it('forces exit 1 when closing hangs past the timeout', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const { run, exit, disconnect } = setup({ close: () => {}, timeoutMs: 5000 });

        void run('SIGTERM'); // the server never finishes closing
        await vi.advanceTimersByTimeAsync(4999);
        expect(exit).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(2);

        expect(exit).toHaveBeenCalledExactlyOnceWith(1);
        expect(disconnect).not.toHaveBeenCalled();
        expect(logs.text()).toContain('Forced shutdown after timeout');
    });

    it('does not force an exit after a normal close finished', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const { run, exit } = setup({ timeoutMs: 5000 });

        await run('SIGTERM');
        await vi.advanceTimersByTimeAsync(10_000);

        expect(exit).toHaveBeenCalledExactlyOnceWith(0);
    });
});
