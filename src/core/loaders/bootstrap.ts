import type { Server } from 'node:http';
import { logger } from '../logger.js';
import { safeError } from '../logging/safeError.js';
import { DatabaseNotReadyError } from '../db/readiness.js';

export interface BootDeps {
    connect: () => Promise<void>;
    // Resolves when the database can take traffic (replica set, migrations, indexes)
    checkReady: () => Promise<void>;
    listen: () => Promise<Server>;
    disconnect: () => Promise<void>;
    exit: (code: number) => void;
}

type Stage = 'connect' | 'ready' | 'listen';

const FAILURE_MESSAGE: Record<Stage, string> = {
    connect: 'MongoDB connection failed',
    ready: 'Database is not ready, refusing to start',
    listen: 'Server failed to start',
};

// Start-up order: connect, check the database, then listen. The API never listens on a database
// that is not ready. On any failure it logs, closes the connection it opened, and exits with 1.
// It returns the server, or undefined after a failure (`exit` may not end the process in tests).
export async function startServer(deps: BootDeps): Promise<Server | undefined> {
    let stage: Stage = 'connect';
    let connected = false;
    try {
        await deps.connect();
        connected = true;
        stage = 'ready';
        await deps.checkReady();
        stage = 'listen';
        return await deps.listen();
    } catch (err) {
        // No raw error text: a connection error can name the host or the user.
        logger.error(FAILURE_MESSAGE[stage], {
            error: safeError(err),
            ...(err instanceof DatabaseNotReadyError ? { problems: err.problems } : {}),
        });
        if (connected) {
            try {
                await deps.disconnect();
            } catch (closeErr) {
                logger.error('MongoDB disconnect failed', { error: safeError(closeErr) });
            }
        }
        deps.exit(1);
        return undefined;
    }
}
