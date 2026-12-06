import { describe, expect, it } from 'vitest';
import { AUTH_URLS } from '../rest/v1/paths.js';
import { csrfAgent } from './auth.helpers.js';
import { sessionCount, sessionDoc } from './sessionDocs.js';

const ana = {
    firstName: 'Ana',
    lastName: 'Reyes',
    email: 'ana.reyes@example.com',
    password: 'Password123!',
};

describe(`POST ${AUTH_URLS.register} starts a session`, () => {
    it('gives a new hh.sid, removes the anonymous session, and signs the new user in', async () => {
        const client = await csrfAgent();
        const anonymousSid = client.sid;
        expect(await sessionDoc(anonymousSid)).not.toBeNull();

        const res = await client.post(AUTH_URLS.register).send(ana).expect(201);

        expect(client.lastSetCookie.some((line) => line.startsWith('hh.sid='))).toBe(true);
        expect(client.sid).toBeDefined();
        expect(client.sid).not.toBe(anonymousSid);
        expect(await sessionDoc(anonymousSid)).toBeNull();
        expect(await sessionCount()).toBe(1);
        const doc = await sessionDoc(client.sid);
        expect(doc?.session.userId).toBe(res.body.user.id);
        // the cookie keeps the flags of every session cookie
        const cookie = client.lastSetCookie.find((line) => line.startsWith('hh.sid='))!;
        expect(cookie).toMatch(/HttpOnly/);
        expect(cookie).toMatch(/Secure/);
        expect(cookie).toMatch(/SameSite=Lax/);
    });

    it('signs in at once: GET /auth/me answers the new user', async () => {
        const client = await csrfAgent();
        const res = await client.post(AUTH_URLS.register).send(ana).expect(201);

        const me = await client.get(AUTH_URLS.me);

        expect(me.status).toBe(200);
        expect(me.body.user).toMatchObject({
            id: res.body.user.id,
            name: 'Ana Reyes',
            email: ana.email,
            role: 'customer',
        });
    });

    it('rotates the CSRF token: the old one is 403, the one from GET /auth/csrf works', async () => {
        const client = await csrfAgent();
        const oldToken = client.token!;
        const planted = client.copy(); // the anonymous browser before sign-up
        await client.post(AUTH_URLS.register).send(ana).expect(201);

        client.token = oldToken;
        const stale = await client.post(AUTH_URLS.signOut);
        const newToken = await client.csrf();
        const fresh = await client.post(AUTH_URLS.lookup).send({ email: ana.email });

        expect(stale.status).toBe(403);
        expect(newToken).not.toBe(oldToken);
        expect(fresh.status).toBe(200);
        // the session id planted before sign-up is worthless now
        expect((await planted.get(AUTH_URLS.me)).status).toBe(401);
    });

    it('starts no session when the sign-up is refused (409, 422)', async () => {
        const client = await csrfAgent();
        await client.post(AUTH_URLS.register).send(ana).expect(201);
        const other = await csrfAgent();
        const sid = other.sid;

        await other.post(AUTH_URLS.register).send(ana).expect(409);
        await other
            .post(AUTH_URLS.register)
            .send({ ...ana, email: 'bad' })
            .expect(422);

        expect(other.sid).toBe(sid);
        expect((await sessionDoc(sid))?.session.userId).toBeUndefined();
        expect((await other.get(AUTH_URLS.me)).status).toBe(401);
    });
});
