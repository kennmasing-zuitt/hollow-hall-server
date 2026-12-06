import { logger } from '../core/logger.js';
import { safeError } from '../core/logging/safeError.js';
import { connectDB, disconnectDB } from '../core/loaders/connectToMongo.js';
import { changeRole, parseAdminRoleArgs } from './adminRoleCommand.js';

// npm run admin:grant -- --email <email> [--revoke]   (see adminRoleCommand.ts)
const args = parseAdminRoleArgs(process.argv.slice(2));
if (!args.ok) {
    logger.error(args.message);
    process.exit(1);
}

try {
    await connectDB();
    const result = await changeRole(args);
    if (result.ok) logger.info(result.message);
    else {
        logger.error(result.message);
        process.exitCode = 1;
    }
} catch (err) {
    logger.error('Changing the role failed', { error: safeError(err) });
    process.exitCode = 1;
} finally {
    await disconnectDB();
}
