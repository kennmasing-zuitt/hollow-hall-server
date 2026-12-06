import { describe, expect, it } from 'vitest';
import { AUTH_URLS } from '../rest/v1/paths.js';
import { csrfAgent, registerTestUser, signInAs } from './auth.helpers.js';
import { sessionCount, sessionDoc } from './sessionDocs.js';

describe('the session changes at sign-in', () => {
    it('gives a new session id and token, removes the old document, and rejects the old token', async () => {
        const { user } = await registerTestUser();
        const client = await csrfAgent();
        const before = client.copy(); // the browser before it signed in
        const oldSid = client.sid;
        const oldToken = client.token!;

        const newToken = await signInAs(client, user.id);

        expect(client.sid).not.toBe(oldSid);
        expect(newToken).not.toBe(oldToken);
        expect(await sessionDoc(oldSid)).toBeNull();
        expect(await sessionCount()).toBe(1);
        // the planted session id and its token are worth nothing now
        expect((await before.get(AUTH_URLS.me)).status).toBe(401);
        expect((await before.post(AUTH_URLS.signOut)).status).toBe(403);
        // the new cookie with the old token fails; with the new token it works
        client.token = oldToken;
        expect((await client.post(AUTH_URLS.signOut)).status).toBe(403);
        client.token = newToken;
        expect((await client.get(AUTH_URLS.me)).status).toBe(200);
    });
});

describe('the session changes at sign-out', () => {
    it('kills the old token, and a new GET /auth/csrf starts a new anonymous session', async () => {
        const { user } = await registerTestUser();
        const client = await csrfAgent();
        await signInAs(client, user.id);
        const signedIn = client.copy();
        const oldToken = client.token!;

        await client.post(AUTH_URLS.signOut).expect(200);

        expect(client.cookie).toBeUndefined();
        expect(await sessionDoc(signedIn.sid)).toBeNull();
        expect((await signedIn.post(AUTH_URLS.signOut)).status).toBe(403);
        expect((await signedIn.get(AUTH_URLS.me)).status).toBe(401);

        const token = await client.csrf();
        expect(token).not.toBe(oldToken);
        expect(client.sid).toBeDefined();
        expect(client.sid).not.toBe(signedIn.sid);
        await client.post(AUTH_URLS.signOut).expect(200); // the new token works
    });
});
