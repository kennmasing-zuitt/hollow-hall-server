import type { Server } from 'node:http';
import { env } from '../config/env.js';
import { logger } from '../logger.js';
import { createApp } from './app.js';

// Resolves when the server listens; rejects when it cannot (for example EADDRINUSE or a bad
// module setup). The caller decides what to do: this function never exits the process.
export default function startExpress(port: number = env.PORT): Promise<Server> {
    return new Promise<Server>((resolve, reject) => {
        const app = createApp();
        const server = app.listen(port);
        server.once('error', reject);
        server.once('listening', () => {
            server.off('error', reject);
            logger.info(`Server listening on http://localhost:${port} [${env.NODE_ENV}]`);
            resolve(server);
        });
    });
}
