import { Router } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../core/loaders/app.js';
import type { AppModule } from '../../../shared/shared.types.js';
import { sessionClient, setCookieLines } from '../../../tests/sessionClient.js';
import { authModule } from '../index.js';
import { AUTH_URLS } from '../rest/v1/paths.js';
import { app, csrfAgent, plainClient, testUser } from './auth.helpers.js';

const body = { ...testUser, email: 'csrf@example.com' };
const invalid = { message: 'Invalid CSRF token.' };

describe(`GET ${AUTH_URLS.csrf}`, () => {
    it('answers { token } and sets the hh.sid cookie with the session flags', async () => {
        const client = plainClient();
        const res = await client.get(AUTH_URLS.csrf);

        expect(res.status).toBe(200);
        expect(Object.keys(res.body)).toEqual(['token']);
        expect(res.body.token).toMatch(/^[A-Za-z0-9_-]{43,}$/);
        expect(res.headers['cache-control']).toBe('no-store');
        const cookie = setCookieLines(res).find((c) => c.startsWith('hh.sid='));
        expect(cookie).toBeDefined();
        expect(cookie).toContain('HttpOnly');
        expect(cookie).toContain('Secure');
        expect(cookie).toContain('SameSite=Lax');
        // express-session sends Expires (7 days from now), not Max-Age
        const expires = /Expires=([^;]+)/.exec(cookie ?? '')?.[1] ?? '';
        expect(Math.abs(Date.parse(expires) - (Date.now() + 7 * 24 * 60 * 60 * 1000))).toBeLessThan(
            60_000,
        );
        expect(cookie).toContain('Path=/');
    });

    it('gives the same token again in one session, and another token to another browser', async () => {
        const a = await csrfAgent();
        const b = await csrfAgent();
        const again = await a.get(AUTH_URLS.csrf);

        expect(again.body.token).toBe(a.token);
        expect(b.token).not.toBe(a.token);
        expect(b.sid).not.toBe(a.sid);
    });

    it('does not set a Secure cookie over plain http without a trusted proxy header', async () => {
        const res = await request(app).get(AUTH_URLS.csrf);

        expect(res.status).toBe(200);
        expect(res.headers['set-cookie']).toBeUndefined(); // express-session refuses to send it
    });
});

describe('every POST needs X-CSRF-Token, auth routes included', () => {
    it('rejects register with no header, a wrong token, another session token, or no cookie', async () => {
        const client = await csrfAgent();
        const other = await csrfAgent();

        const noHeader = await client.post(AUTH_URLS.register).set('X-CSRF-Token', '').send(body);
        const wrong = await client.post(AUTH_URLS.register).set('X-CSRF-Token', 'nope').send(body);
        const otherToken = await client
            .post(AUTH_URLS.register)
            .set('X-CSRF-Token', other.token!)
            .send(body);
        const fresh = plainClient();
        fresh.token = client.token; // right token, but no cookie: no session
        const noCookie = await fresh.post(AUTH_URLS.register).send(body);

        for (const res of [noHeader, wrong, otherToken, noCookie]) {
            expect(res.status).toBe(403);
            expect(res.body).toEqual(invalid);
        }
    });

    it('checks the token before the input: register {} without a token is 403, not 422', async () => {
        const client = await csrfAgent();
        client.token = undefined;

        const res = await client.post(AUTH_URLS.register).send({});

        expect(res.status).toBe(403);
    });

    it('accepts register with the session token', async () => {
        const client = await csrfAgent();

        const res = await client.post(AUTH_URLS.register).send(body);

        expect(res.status).toBe(201);
    });

    it('does not ask a token for GET', async () => {
        const client = await csrfAgent();
        client.token = undefined;

        await client.get(AUTH_URLS.csrf).expect(200);
    });

    it('also guards PUT, PATCH and DELETE', async () => {
        const router = Router();
        router.put('/', (_req, res) => void res.json({ ok: true }));
        router.patch('/', (_req, res) => void res.json({ ok: true }));
        router.delete('/', (_req, res) => void res.json({ ok: true }));
        const writes: AppModule = { name: 'writes', basePath: '/writes', routers: { v1: router } };
        const client = sessionClient(createApp({ mods: [authModule, writes] }));
        const token = await client.csrf();
        client.token = undefined;

        for (const method of ['put', 'patch', 'delete'] as const) {
            const denied = await client[method]('/api/v1/writes');
            expect(denied.status, method).toBe(403);
            expect(denied.body).toEqual(invalid);
            const allowed = await client[method]('/api/v1/writes').set('X-CSRF-Token', token);
            expect(allowed.status, method).toBe(200);
        }
    });
});
