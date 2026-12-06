import mongoose from 'mongoose';

export type Session = mongoose.mongo.ClientSession;

// Runs `fn` in a MongoDB transaction: commits when it returns, aborts when it throws (the error
// is rethrown). A transient error such as a write conflict runs `fn` again, so `fn` must only
// change data through the session it is given. Never call a payment or e-mail provider inside it.
export function withTransaction<T>(fn: (session: Session) => Promise<T>): Promise<T> {
    return mongoose.connection.transaction((session) => fn(session));
}
