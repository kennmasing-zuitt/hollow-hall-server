import MongoStore from 'connect-mongo';
import mongoose from 'mongoose';
import { SESSION_TTL_MS } from '../config/session.js';

// The driver client of the Mongoose connection, once it is connected. createApp runs before the
// connection in some entry points (and in tests), so the store waits for it.
function connectedClient(): Promise<mongoose.mongo.MongoClient> {
    const conn = mongoose.connection;
    if (conn.readyState === 1) return Promise.resolve(conn.getClient());
    return new Promise((resolve) => conn.once('connected', () => resolve(conn.getClient())));
}

// The `sessions` collection belongs to connect-mongo. `stringify: false` keeps `session` an
// object so `session.userId` can be indexed and queried. Migration 0002 owns the indexes
// (the TTL on `expires` and `session.userId`), so the library must not make its own.
export function createSessionStore(): MongoStore {
    return MongoStore.create({
        clientPromise: connectedClient(),
        collectionName: 'sessions',
        stringify: false,
        autoRemove: 'disabled',
        ttl: SESSION_TTL_MS / 1000,
        touchAfter: 24 * 60 * 60,
    });
}
