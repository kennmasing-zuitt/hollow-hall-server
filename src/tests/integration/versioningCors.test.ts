// EBS-69, acceptance 3 (and the separate GET /health of acceptance 2): the client talks to
// `<origin>/api/v1` with root-relative paths and `withCredentials: true` (hollow-hall-client
// src/api.js: baseURL = VITE_API_URL, header X-CSRF-Token). This file drives the API the way that
// configuration does: /api/v1, the v2-to-v1 fallback, unsupported versions, the session cookie and CORS.
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { env } from '../../core/config/env.js';
import { app, registerTestUser, csrfAgent, testUser } from '../../mods/auth/tests/auth.helpers.js';
import { setCookieLines } from '../sessionClient.js';
import { V1, V2 } from './contract/endpoints.js';

const trusted = env.CORS_ORIGINS[0] as string;
const foreign = 'https://evil.example';
// What the client builds: VITE_API_URL + the page's path
const clientUrl = (path: string, version = V1): string => `${version}${path}`;

describe('GET /health (outside the 41, outside /api)', () => {
    it('answers 200 {status: ok} with no session, no cookie and no CSRF token', async () => {
        const res = await request(app).get('/health');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ status: 'ok' });
        expect(res.headers['set-cookie']).toBeUndefined();
    });

    it('is not an API version route: /api/v1/health is 404', async () => {
        await request(app).get('/api/v1/health').expect(404);
    });
});

describe('versions', () => {
    it('serves the client base URL /api/v1', async () => {
        const res = await request(app).get(clientUrl('/events')).expect(200);
        expect(Array.isArray(res.body)).toBe(true);
    });

    it('serves every v1 read and write under /api/v2 with the same status (v2 falls back to v1)', async () => {
        const v1 = await request(app).get(clientUrl('/events/search'));
        const v2 = await request(app).get(clientUrl('/events/search', V2));
        expect(v2.status).toBe(v1.status);
        expect(v2.body).toEqual(v1.body);

        // A write: lookup, with one browser and one token per version
        const a = await csrfAgent(app);
        const writeV1 = await a.post(clientUrl('/auth/lookup')).send({ email: 'x@example.com' });
        const writeV2 = await a
            .post(clientUrl('/auth/lookup', V2))
            .send({ email: 'x@example.com' });
        expect([writeV1.status, writeV2.status]).toEqual([200, 200]);
        expect(writeV2.body).toEqual(writeV1.body);

        // The same failure on both: 422 for a bad body, 401 signed out, 403 without a token
        const bad1 = await a.post(clientUrl('/auth/lookup')).send({ email: 'nope' });
        const bad2 = await a.post(clientUrl('/auth/lookup', V2)).send({ email: 'nope' });
        expect([bad1.status, bad2.status]).toEqual([422, 422]);
        expect(bad2.body).toEqual(bad1.body);
        const anon = await csrfAgent(app);
        const me1 = await anon.get(clientUrl('/auth/me'));
        const me2 = await anon.get(clientUrl('/auth/me', V2));
        expect([me1.status, me2.status]).toEqual([401, 401]);
        anon.token = undefined;
        const out2 = await anon.post(clientUrl('/auth/sign-out', V2)).send({});
        expect(out2.status).toBe(403);
    });

    it('shares one session between v1 and v2 (the cookie is not per version)', async () => {
        await registerTestUser();
        const client = await csrfAgent(app);
        await client
            .post(clientUrl('/auth/sign-in', V2))
            .send({ email: testUser.email, password: testUser.password })
            .expect(200);
        await client.csrf();
        await client.get(clientUrl('/auth/me', V1)).expect(200);
        await client.get(clientUrl('/auth/me', V2)).expect(200);
    });

    it.each(['/api/v0/events', '/api/v3/events', '/api/v99/auth/me'])(
        'answers %s with 404 and a {message}, and does not echo the version',
        async (path) => {
            const res = await request(app).get(path);
            expect(res.status).toBe(404);
            expect(res.body).toEqual({ message: 'Unsupported API version.' });
            expect(res.text).not.toMatch(/v99|v3|v0/);
        },
    );

    it('answers /api/x/events and /api/v1/nope with 404 {message}', async () => {
        for (const path of ['/api/x/events', '/api/v1/nope', '/api/nope']) {
            const res = await request(app).get(path);
            expect(res.status, path).toBe(404);
            expect(res.body, path).toEqual({ message: 'Not found.' });
        }
    });

    it('answers an unsupported version on a write only after the CSRF check (no token -> 403)', async () => {
        const client = await csrfAgent(app);
        const withToken = await client.post('/api/v3/holds').send({});
        expect(withToken.status).toBe(404);
        client.token = undefined;
        expect((await client.post('/api/v3/holds').send({})).status).toBe(403);
    });
});

describe('the session cookie (hh.sid)', () => {
    it('is HttpOnly, Secure, SameSite=Lax, path /, 7 days, on sign-in', async () => {
        await registerTestUser();
        const client = await csrfAgent(app);
        const res = await client
            .post(clientUrl('/auth/sign-in'))
            .send({ email: testUser.email, password: testUser.password })
            .expect(200);
        const line = setCookieLines(res).find((l) => l.startsWith('hh.sid='));
        expect(line).toBeDefined();
        expect(line).toMatch(/;\s*HttpOnly/i);
        expect(line).toMatch(/;\s*Secure/i);
        expect(line).toMatch(/;\s*SameSite=Lax/i);
        expect(line).toMatch(/;\s*Path=\//i);
        // express-session sends the 7 days as an Expires date (no Max-Age attribute)
        const expires = /Expires=([^;]+)/i.exec(line ?? '')?.[1];
        const lifetime = Date.parse(expires ?? '') - Date.now();
        expect(Math.abs(lifetime - 7 * 24 * 60 * 60 * 1000)).toBeLessThan(60_000);
        // The token is in the session, never in a cookie of its own
        expect(setCookieLines(res).filter((l) => !l.startsWith('hh.sid='))).toEqual([]);
    });

    it('is not sent over plain http (no X-Forwarded-Proto): no Secure cookie is set', async () => {
        const res = await request(app).get(clientUrl('/auth/csrf')).expect(200);
        expect(res.headers['set-cookie']).toBeUndefined();
    });

    it('is cleared on sign-out', async () => {
        await registerTestUser();
        const client = await csrfAgent(app);
        await client
            .post(clientUrl('/auth/sign-in'))
            .send({ email: testUser.email, password: testUser.password })
            .expect(200);
        await client.csrf();
        const res = await client.post(clientUrl('/auth/sign-out')).send({}).expect(200);
        expect(setCookieLines(res).join('\n')).toMatch(/hh\.sid=;|Expires=Thu, 01 Jan 1970/);
        expect(client.cookie).toBeUndefined();
    });
});

describe('CORS with credentials', () => {
    it('answers the preflight of a trusted origin for a write with the CSRF header, credentials allowed', async () => {
        for (const path of ['/auth/sign-in', '/holds', '/admin/events/abc/cancel']) {
            const res = await request(app)
                .options(clientUrl(path))
                .set('Origin', trusted)
                .set('Access-Control-Request-Method', 'POST')
                .set('Access-Control-Request-Headers', 'content-type,x-csrf-token');
            expect(res.status, path).toBe(204);
            expect(res.headers['access-control-allow-origin']).toBe(trusted);
            expect(res.headers['access-control-allow-credentials']).toBe('true');
            expect(res.headers['access-control-allow-headers']?.toLowerCase()).toContain(
                'x-csrf-token',
            );
        }
    });

    it('allows PUT, PATCH and DELETE in the preflight', async () => {
        const res = await request(app)
            .options(clientUrl('/holds/abc'))
            .set('Origin', trusted)
            .set('Access-Control-Request-Method', 'DELETE');
        expect(res.headers['access-control-allow-methods']).toMatch(/PUT.*PATCH.*DELETE/);
    });

    it('answers a real credentialed read from a trusted origin with that origin (never *)', async () => {
        const res = await request(app).get(clientUrl('/events')).set('Origin', trusted);
        expect(res.headers['access-control-allow-origin']).toBe(trusted);
        expect(res.headers['access-control-allow-credentials']).toBe('true');
    });

    it('gives a foreign origin no CORS headers on a read', async () => {
        const res = await request(app).get(clientUrl('/events')).set('Origin', foreign);
        expect(res.headers['access-control-allow-origin']).toBeUndefined();
        expect(res.headers['access-control-allow-credentials']).toBeUndefined();
    });

    it('refuses a write from a foreign origin before the session, even with a valid token', async () => {
        const client = await csrfAgent(app);
        const res = await client
            .post(clientUrl('/auth/lookup'))
            .set('Origin', foreign)
            .send({ email: 'x@example.com' });
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ message: 'Origin not allowed.' });
        expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('answers the preflight of a foreign origin with no allow headers', async () => {
        const res = await request(app)
            .options(clientUrl('/auth/sign-in'))
            .set('Origin', foreign)
            .set('Access-Control-Request-Method', 'POST')
            .set('Access-Control-Request-Headers', 'x-csrf-token');
        expect(res.headers['access-control-allow-origin']).toBeUndefined();
        expect(res.headers['access-control-allow-credentials']).toBeUndefined();
    });
});
