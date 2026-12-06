import { connectDB, disconnectDB } from './core/loaders/connectToMongo.js';
import { startServer } from './core/loaders/bootstrap.js';
import gracefulShutdown from './core/loaders/gracefulShutdown.js';
import startExpress from './core/loaders/startExpress.js';
import { checkDatabaseReady } from './core/db/readiness.js';
import { enquiriesService } from './mods/enquiries/service/index.js';

const server = await startServer({
    connect: connectDB,
    checkReady: () => checkDatabaseReady(),
    recover: async () => void (await enquiriesService.recoverQueuedReplies()),
    listen: () => startExpress(),
    disconnect: disconnectDB,
    exit: (code) => process.exit(code),
});
if (server) gracefulShutdown(server);
