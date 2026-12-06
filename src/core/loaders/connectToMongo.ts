import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { logger } from '../logger.js';
import { safeError } from '../logging/safeError.js';

// TODO(EBS-55): autoIndex stays on in every environment, production included. The User model
// still writes to the collection `User`, and migration 0001 only guards `users`, so the schema is
// the only thing that builds the unique email index the live sign-up depends on (register uses
// E11000 to detect a duplicate email). When EBS-55 moves the model to `users`, turn it off in
// production and let migrations own every index.
export function mongoConnectOptions(): mongoose.ConnectOptions {
    return { autoIndex: true };
}

export async function connectDB(): Promise<void> {
    // Never log queries, not even in development: query debug output prints filters and
    // documents (emails, hashes, booking data). Kept off on purpose.
    mongoose.set('debug', false);

    mongoose.connection.on('connected', () => {
        const { host, port, name } = mongoose.connection;
        logger.info('MongoDB connected', { host, port, db: name });
    });

    mongoose.connection.on('error', (err: unknown) => {
        logger.error('MongoDB error', { error: safeError(err) });
    });

    mongoose.connection.on('disconnected', () => {
        logger.warn('MongoDB disconnected');
    });

    // The URI can hold a password: it is never logged.
    await mongoose.connect(env.MONGO_URI, mongoConnectOptions());
}

export async function disconnectDB(): Promise<void> {
    await mongoose.disconnect();
    logger.info('MongoDB connection closed');
}
