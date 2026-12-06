import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { AUTH_URLS } from '../rest/v1/paths.js';
import { csrfAgent, plainClient, registerTestUser, signInAs } from './auth.helpers.js';
import { allSessionDocs, expireSession, sessionCount, sessionDoc } from './sessionDocs.js';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('sessions collection (connect-mongo, stringify: false)', () => {
    it('GET /auth/csrf stores an object session with a string _id and a 7-day Date expires', async () => {
        const client = await csrfAgent();

        const docs = await allSessionDocs();
        expect(docs).toHaveLength(1);
        const doc = docs[0]!;
        expect(typeof doc._id).toBe('string');
        expect(doc._id).toBe(client.sid);
        expect(doc.expires).toBeInstanceOf(Date);
        expect(Math.abs(doc.expires.getTime() - (Date.now() + 7 * DAY_MS))).toBeLessThan(60_000);
        // an object, not a JSON string: that is what makes session.userId indexable
        expect(typeof doc.session).toBe('object');
        expect(doc.session.cookie).toBeTypeOf('object');
        expect(doc.session.csrfToken).toBe(client.token);
        expect(doc.session.userId).toBeUndefined();
    });

    it('a signed-in session has session.userId as a string', async () => {
        const { user } = await registerTestUser();
        const client = await csrfAgent();
        await signInAs(client, user.id);

        const doc = await sessionDoc(client.sid);
        expect(doc?.session.userId).toBe(user.id);
        expect(doc?.session.csrfToken).toBe(client.token);
    });

    it('stores nothing for a visitor who never asked for a token', async () => {
        const res = await plainClient().get(AUTH_URLS.me);

        expect(res.status).toBe(401);
        expect(res.headers['set-cookie']).toBeUndefined();
        expect(await sessionCount()).toBe(0);
    });

    it('has the TTL index on expires and the index on session.userId (migration 0002)', async () => {
        const indexes = await mongoose.connection.collection('sessions').listIndexes().toArray();
        const byName = Object.fromEntries(indexes.map((i) => [i.name as string, i]));

        expect(byName['expires_1']).toMatchObject({ key: { expires: 1 }, expireAfterSeconds: 0 });
        expect(byName['session.userId_1']).toMatchObject({ key: { 'session.userId': 1 } });
    });

    it('treats an expired session as signed out before the TTL deletes it', async () => {
        const { user } = await registerTestUser();
        const client = await csrfAgent();
        await signInAs(client, user.id);
        await client.get(AUTH_URLS.me).expect(200);

        await expireSession(client.sid);

        expect(await sessionDoc(client.sid)).not.toBeNull(); // still in the collection
        const res = await client.get(AUTH_URLS.me);
        expect(res.status).toBe(401);
        expect(res.body).toEqual({ message: 'Sign in required.' });
        // and the old token is no use either
        await client.post(AUTH_URLS.signOut).expect(403);
    });
});
