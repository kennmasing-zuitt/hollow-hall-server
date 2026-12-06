import { env } from '../config/env.js';
import { logger } from '../logger.js';
import { safeError } from '../logging/safeError.js';
import { createApp } from './app.js';

export default function startExpress() {
    const app = createApp();

    const server = app.listen(env.PORT, () => {
        logger.info(`Server listening on http://localhost:${env.PORT} [${env.NODE_ENV}]`);
    });

    server.on('error', (err) => {
        logger.error('Server failed to start', { error: safeError(err) });
        process.exit(1);
    });

    return server;
}
