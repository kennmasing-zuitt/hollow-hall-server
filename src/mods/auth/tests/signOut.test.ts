import { describe, expect, it } from 'vitest';
import { setCookieLines } from '../../../tests/sessionClient.js';
import { AUTH_URLS } from '../rest/v1/paths.js';
import { csrfAgent, plainClient, signedInClient } from './auth.helpers.js';
import { sessionCount, sessionDoc } from './sessionDocs.js';

describe(`POST ${AUTH_URLS.signOut}`, () => {
    it('ends a signed-in session: 200 { ok: true }, document deleted, cookie cleared', async () => {
        const { client } = await signedInClient();
        const sid = client.sid;

        const res = await client.post(AUTH_URLS.signOut);

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ ok: true });
        expect(await sessionDoc(sid)).toBeNull();
        const cleared = setCookieLines(res).find((c) => c.startsWith('hh.sid='));
        expect(cleared).toMatch(/^hh\.sid=;/);
        expect(cleared).toContain('Expires=Thu, 01 Jan 1970');
        expect(cleared).toContain('HttpOnly');
        expect(cleared).toContain('Secure');
        expect(cleared).toContain('SameSite=Lax');
        expect(client.cookie).toBeUndefined();
    });

    it('also answers 200 for an anonymous session that has a valid token', async () => {
        const client = await csrfAgent();

        const res = await client.post(AUTH_URLS.signOut);

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ ok: true });
        expect(await sessionCount()).toBe(0);
    });

    it('is 403 without the CSRF token, and the session stays', async () => {
        const { client } = await signedInClient();
        client.token = undefined;

        const res = await client.post(AUTH_URLS.signOut);

        expect(res.status).toBe(403);
        expect(res.body).toEqual({ message: 'Invalid CSRF token.' });
        expect(await sessionDoc(client.sid)).not.toBeNull();
    });

    it('is 403 for a browser with no session at all', async () => {
        const res = await plainClient().post(AUTH_URLS.signOut);

        expect(res.status).toBe(403);
    });
});
