import mongoose from 'mongoose';

// The documents connect-mongo keeps in `sessions`, read straight from the collection.
export interface SessionDoc {
    _id: string;
    expires: Date;
    session: { cookie: Record<string, unknown>; userId?: string; csrfToken?: string };
}

const sessions = () => mongoose.connection.collection<SessionDoc>('sessions');
export const allSessionDocs = (): Promise<SessionDoc[]> => sessions().find({}).toArray();
export const sessionDoc = (sid: string | undefined): Promise<SessionDoc | null> =>
    sessions().findOne({ _id: sid as string });
export const sessionCount = (): Promise<number> => sessions().countDocuments();
export const expireSession = (sid: string | undefined): Promise<unknown> =>
    sessions().updateOne(
        { _id: sid as string },
        { $set: { expires: new Date(Date.now() - 1000) } },
    );
