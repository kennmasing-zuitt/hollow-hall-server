import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { logger } from '../logger.js';
import { safeError } from '../logging/safeError.js';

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

    // The URI can hold a password: it is never logged. Production builds indexes only through
    // migrations (see migrations/), never from the schemas at connect time.
    await mongoose.connect(env.MONGO_URI, { autoIndex: !env.isProduction });
}

export async function disconnectDB(): Promise<void> {
    await mongoose.disconnect();
    logger.info('MongoDB connection closed');
}
