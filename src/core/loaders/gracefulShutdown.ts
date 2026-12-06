import type { Server } from 'node:http';
import { logger } from '../logger.js';
import { safeError } from '../logging/safeError.js';
import { disconnectDB } from './connectToMongo.js';

// A rejection reason or exception can be anything, with any text in it (a provider response, a
// query filter). Only the name, code and file:line frames are logged.
export function logProcessFailure(
    kind: 'unhandledRejection' | 'uncaughtException',
    reason: unknown,
) {
    logger.error(
        kind === 'unhandledRejection' ? 'Unhandled promise rejection' : 'Uncaught exception',
        { error: safeError(reason) },
    );
}

export interface ShutdownDeps {
    server: Pick<Server, 'close'>;
    // Background jobs (the hold expiry timer): stopped after the HTTP server closes and before
    // MongoDB closes, so a scan never runs on a closed connection.
    stopJobs?: () => Promise<void>;
    disconnect: () => Promise<void>;
    exit: (code: number) => void;
    // Force an exit when closing hangs (for example a stuck keep-alive connection)
    timeoutMs?: number;
}

function closeServer(server: Pick<Server, 'close'>): Promise<void> {
    return new Promise((resolve, reject) => {
        server.close((err?: Error) => {
            // A server that is not listening has nothing left to close
            if (err && (err as { code?: string }).code !== 'ERR_SERVER_NOT_RUNNING') reject(err);
            else resolve();
        });
    });
}

// Order: stop accepting requests and wait for the running ones, stop the background jobs, then
// close MongoDB, then exit. A second signal while this runs is only logged. A failure in any step
// is logged, the other steps still run, and the exit code is 1. The returned promise never rejects.
export function createShutdown({
    server,
    stopJobs,
    disconnect,
    exit,
    timeoutMs = 10_000,
}: ShutdownDeps) {
    let shuttingDown = false;

    return async function shutdown(signal: string, exitCode = 0): Promise<void> {
        if (shuttingDown) {
            logger.info(`${signal} received, already shutting down`);
            return;
        }
        shuttingDown = true;
        logger.info(`${signal} received, shutting down`);

        const timer = setTimeout(() => {
            logger.error('Forced shutdown after timeout');
            exit(1);
        }, timeoutMs);
        timer.unref();

        let code = exitCode;
        try {
            await closeServer(server);
            logger.info('HTTP server closed');
        } catch (err) {
            logger.error('HTTP server close failed', { error: safeError(err) });
            code = 1;
        }
        try {
            await stopJobs?.();
        } catch (err) {
            logger.error('Background jobs stop failed', { error: safeError(err) });
            code = 1;
        }
        try {
            await disconnect();
        } catch (err) {
            logger.error('MongoDB disconnect failed', { error: safeError(err) });
            code = 1;
        }
        clearTimeout(timer);
        logger.info('Shutdown complete');
        exit(code);
    };
}

export default function gracefulShutdown(server: Server, stopJobs?: () => Promise<void>): void {
    const shutdown = createShutdown({
        server,
        stopJobs,
        disconnect: disconnectDB,
        exit: (code) => process.exit(code),
    });

    // Exit code 0 after a signal, 1 after a crash
    process.on('SIGINT', () => void shutdown('SIGINT'));
    process.on('SIGTERM', () => void shutdown('SIGTERM'));

    process.on('unhandledRejection', (reason) => {
        logProcessFailure('unhandledRejection', reason);
        void shutdown('unhandledRejection', 1);
    });

    process.on('uncaughtException', (err) => {
        logProcessFailure('uncaughtException', err);
        void shutdown('uncaughtException', 1);
    });
}
