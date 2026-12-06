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

export default function gracefulShutdown(server: Server): void {
    let shuttingDown = false;

    function shutdown(signal: string, exitCode = 0) {
        if (shuttingDown) return; // ignore a second Ctrl+C while closing
        shuttingDown = true;
        logger.info(`${signal} received, shutting down`);

        // 1. Stop accepting new requests; wait for in-flight ones to finish
        server.close(async () => {
            // 2. Close the database connection
            await disconnectDB();
            logger.info('Shutdown complete');
            // 3. Exit (1 after a crash, 0 after a signal)
            process.exit(exitCode);
        });

        // Safety net: force exit if something hangs (e.g. a stuck keep-alive connection)
        setTimeout(() => {
            logger.error('Forced shutdown after timeout');
            process.exit(1);
        }, 10_000).unref();
    }

    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));

    process.on('unhandledRejection', (reason) => {
        logProcessFailure('unhandledRejection', reason);
        shutdown('unhandledRejection', 1);
    });

    process.on('uncaughtException', (err) => {
        logProcessFailure('uncaughtException', err);
        shutdown('uncaughtException', 1);
    });
}
