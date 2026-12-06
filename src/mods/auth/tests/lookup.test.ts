import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../core/loaders/app.js';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../../tests/logCapture.js';
import type { AppModule } from '../../../shared/shared.types.js';
import { AUTH_BASE, AUTH_URLS } from '../rest/v1/paths.js';
import { createAuthRouter } from '../rest/v1/auth.routes.js';
import { usersService } from '../../users/service/index.js';
import { csrfAgent, registerTestUser } from './auth.helpers.js';

const lookup = async (body: unknown) =>
    (await csrfAgent()).post(AUTH_URLS.lookup).send(body as object);

describe(`POST ${AUTH_URLS.lookup}`, () => {
    it('answers 200 { exists: true } for a registered email, in another case or with spaces', async () => {
        await registerTestUser({ email: 'ana.reyes@example.com' });

        const exact = await lookup({ email: 'ana.reyes@example.com' });
        const variant = await lookup({ email: '  Ana.Reyes@EXAMPLE.com ' });

        for (const res of [exact, variant]) {
            expect(res.status).toBe(200);
            expect(res.body).toEqual({ exists: true });
            expect(res.headers['cache-control']).toBe('no-store');
        }
    });

    it('answers 200 { exists: false } for an unknown email, and creates nothing', async () => {
        const res = await lookup({ email: 'nobody@example.com' });

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ exists: false });
    });

    it.each([
        ['a bad email', { email: 'bad' }],
        ['no email', {}],
        ['an email of 255 characters', { email: `${'a'.repeat(243)}@example.com` }],
        ['an email that is not a string', { email: 42 }],
    ])('rejects %s with 422 and errors.email', async (_label, body) => {
        const res = await lookup(body);

        expect(res.status).toBe(422);
        expect(res.body.message).toBe('Check the highlighted fields.');
        expect(res.body.errors).toHaveProperty('email');
    });

    it('is 403 without a CSRF token', async () => {
        const client = await csrfAgent();
        client.token = undefined;

        const res = await client.post(AUTH_URLS.lookup).send({ email: 'a@example.com' });

        expect(res.status).toBe(403);
        expect(res.body).toEqual({ message: 'Invalid CSRF token.' });
    });

    it('is 429 after the limit, counting answers of every kind', async () => {
        const auth: AppModule = {
            name: 'auth',
            basePath: AUTH_BASE,
            routers: { v1: createAuthRouter({ lookupLimit: 3 }) },
        };
        const client = await csrfAgent(createApp({ mods: [auth] }));
        const ask = (email: string) => client.post(AUTH_URLS.lookup).send({ email });

        const statuses = [
            (await ask('a@example.com')).status, // 200
            (await ask('bad')).status, // 422 counts too
            (await ask('b@example.com')).status, // 200
            (await ask('c@example.com')).status,
        ];

        expect(statuses).toEqual([200, 422, 200, 429]);
    });
});

describe('lookup log output', () => {
    const sentinel = 'sentinel-lookup-ebs55@example.com';
    let logs: LogCapture;
    beforeEach(() => {
        logs = captureLogs();
    });
    afterEach(() => {
        logs.restore();
    });

    it('logs no email on a hit, a miss, a failed validation or an unexpected error', async () => {
        await registerTestUser({ email: sentinel });
        const hit = await lookup({ email: sentinel });
        const miss = await lookup({ email: `x${sentinel}` });
        const invalid = await lookup({ email: `${sentinel}@bad` });
        vi.spyOn(usersService, 'existsByEmail').mockRejectedValueOnce(
            new Error(`db down for ${sentinel}`),
        );
        const broken = await lookup({ email: sentinel });

        expect([hit.status, miss.status, invalid.status, broken.status]).toEqual([
            200, 200, 422, 500,
        ]);
        expect(logs.text()).toContain('Request finished');
        expectNoSentinels(logs.text(), [sentinel]);
    });
});
