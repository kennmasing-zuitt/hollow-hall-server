import { connectDB } from './core/loaders/connectToMongo.js';
import gracefulShutdown from './core/loaders/gracefulShutdown.js';
import startExpress from './core/loaders/startExpress.js';
import { logger } from './core/logger.js';
import { safeError } from './core/logging/safeError.js';

// call a self-calling function to start the server
(async (): Promise<void> => {
    try {
        await connectDB();
    } catch (err) {
        // No raw error text: a connection error can name the host or the user.
        logger.error('MongoDB connection failed', { error: safeError(err) });
        process.exit(1);
    }
    const server = startExpress();
    gracefulShutdown(server);
})();
