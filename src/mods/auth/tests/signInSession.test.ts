import { describe, expect, it } from 'vitest';
import { AUTH_URLS } from '../rest/v1/paths.js';
import { csrfAgent, registerTestUser, testUser } from './auth.helpers.js';
import { sessionCount, sessionDoc } from './sessionDocs.js';

const credentials = { email: testUser.email, password: testUser.password };
const DAY_MS = 24 * 60 * 60 * 1000;

describe(`POST ${AUTH_URLS.signIn} starts a session`, () => {
    it('replaces the session id: the planted anonymous session is worthless afterwards', async () => {
        const { user } = await registerTestUser();
        const client = await csrfAgent();
        const before = client.copy(); // a browser holding the id planted before sign-in
        const anonymousSid = client.sid;

        await client.post(AUTH_URLS.signIn).send(credentials).expect(200);

        expect(client.sid).toBeDefined();
        expect(client.sid).not.toBe(anonymousSid);
        expect(await sessionDoc(anonymousSid)).toBeNull();
        expect(await sessionCount()).toBe(1);
        expect((await sessionDoc(client.sid))?.session.userId).toBe(user.id);
        expect((await before.get(AUTH_URLS.me)).status).toBe(401);
        expect((await before.post(AUTH_URLS.signOut)).status).toBe(403);
    });

    it('sets hh.sid as HttpOnly, Secure, SameSite=Lax, expiring in 7 days', async () => {
        await registerTestUser();
        const client = await csrfAgent();

        await client.post(AUTH_URLS.signIn).send(credentials).expect(200);

        const cookie = client.lastSetCookie.find((line) => line.startsWith('hh.sid='))!;
        expect(cookie).toMatch(/HttpOnly/);
        expect(cookie).toMatch(/Secure/);
        expect(cookie).toMatch(/SameSite=Lax/);
        // express-session sends Expires (not Max-Age): 7 days from now, give or take a minute
        const expires = new Date(/Expires=([^;]+)/.exec(cookie)![1]!).getTime();
        expect(Math.abs(expires - (Date.now() + 7 * DAY_MS))).toBeLessThan(60_000);
    });

    it('rotates the CSRF token: the old one is 403, the one from GET /auth/csrf works', async () => {
        await registerTestUser();
        const client = await csrfAgent();
        const oldToken = client.token!;
        await client.post(AUTH_URLS.signIn).send(credentials).expect(200);

        client.token = oldToken;
        const stale = await client.post(AUTH_URLS.signOut);
        const newToken = await client.csrf();
        const fresh = await client.post(AUTH_URLS.signOut);

        expect(stale.status).toBe(403);
        expect(newToken).not.toBe(oldToken);
        expect(fresh.status).toBe(200);
    });

    it('keeps the user signed in across requests and from a copy of the cookie', async () => {
        const { user } = await registerTestUser();
        const client = await csrfAgent();
        await client.post(AUTH_URLS.signIn).send(credentials).expect(200);

        const first = await client.get(AUTH_URLS.me);
        const second = await client.get(AUTH_URLS.me);
        const copy = await client.copy().get(AUTH_URLS.me);

        for (const res of [first, second, copy]) {
            expect(res.status).toBe(200);
            expect(res.body.user.id).toBe(user.id);
        }
        const days = ((await sessionDoc(client.sid))!.expires.getTime() - Date.now()) / DAY_MS;
        expect(days).toBeGreaterThan(6.9);
        expect(days).toBeLessThanOrEqual(7);
    });

    it('gives a signed-in browser a new session id when it signs in as another user', async () => {
        await registerTestUser();
        await registerTestUser({ email: 'other@example.com' });
        const client = await csrfAgent();
        await client.post(AUTH_URLS.signIn).send(credentials).expect(200);
        await client.csrf();
        const firstSid = client.sid;

        const res = await client
            .post(AUTH_URLS.signIn)
            .send({ email: 'other@example.com', password: testUser.password })
            .expect(200);

        expect(res.body.user.email).toBe('other@example.com');
        expect(client.sid).not.toBe(firstSid);
        expect(await sessionDoc(firstSid)).toBeNull();
        expect(await sessionCount()).toBe(1);
    });
});
