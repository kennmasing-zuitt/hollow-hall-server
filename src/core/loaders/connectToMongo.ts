import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { logger } from '../logger.js';
import { safeError } from '../logging/safeError.js';

// Indexes: in production migrations own every index (migrate-mongo runs before the app starts, see
// src/core/db/requiredIndexes.ts), so Mongoose builds none. Everywhere else the schema may build
// its own, so local development and tests work on an empty database. `users.email` is unique in
// both cases: migration 0001 makes it, and a test proves it.
export function mongoConnectOptions(nodeEnv: string = env.NODE_ENV): mongoose.ConnectOptions {
    return { autoIndex: nodeEnv !== 'production' };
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
