import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { env } from '../config/env.js';
import { createApp } from '../loaders/app.js';
import { bootstrappedClient } from '../../tests/sessionClient.js';
import { AUTH_URLS } from '../../mods/auth/rest/v1/paths.js';

const trusted = env.CORS_ORIGINS[0] as string;
const foreign = 'https://evil.example';

describe('CORS', () => {
    it('answers the preflight of a trusted origin with credentials and X-CSRF-Token allowed', async () => {
        const res = await request(createApp())
            .options(AUTH_URLS.register)
            .set('Origin', trusted)
            .set('Access-Control-Request-Method', 'POST')
            .set('Access-Control-Request-Headers', 'content-type,x-csrf-token');

        expect(res.status).toBe(204);
        expect(res.headers['access-control-allow-origin']).toBe(trusted);
        expect(res.headers['access-control-allow-credentials']).toBe('true');
        expect(res.headers['access-control-allow-headers']?.toLowerCase()).toContain(
            'x-csrf-token',
        );
    });

    it('allows the Idempotency-Key header of the hold routes in the preflight (EBS-61)', async () => {
        const res = await request(createApp())
            .options('/api/v1/holds')
            .set('Origin', trusted)
            .set('Access-Control-Request-Method', 'POST')
            .set('Access-Control-Request-Headers', 'content-type,x-csrf-token,idempotency-key');

        expect(res.status).toBe(204);
        expect(res.headers['access-control-allow-headers']?.toLowerCase()).toContain(
            'idempotency-key',
        );
    });

    it('gives a foreign origin no CORS headers, and no 500', async () => {
        const res = await request(createApp())
            .options(AUTH_URLS.register)
            .set('Origin', foreign)
            .set('Access-Control-Request-Method', 'POST');

        expect(res.status).toBeLessThan(500);
        expect(res.headers['access-control-allow-origin']).toBeUndefined();
        expect(res.headers['access-control-allow-credentials']).toBeUndefined();

        const get = await request(createApp()).get('/health').set('Origin', foreign);
        expect(get.status).toBe(200);
        expect(get.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('is never a wildcard', async () => {
        const res = await request(createApp()).get('/health').set('Origin', trusted);

        expect(res.headers['access-control-allow-origin']).toBe(trusted);
        expect(res.headers['access-control-allow-origin']).not.toBe('*');
    });
});

describe('origin guard', () => {
    it('rejects a write from a foreign origin even with a valid session and token', async () => {
        const client = await bootstrappedClient(createApp());

        const res = await client.post(AUTH_URLS.signOut).set('Origin', foreign);

        expect(res.status).toBe(403);
        expect(res.body).toEqual({ message: 'Origin not allowed.' });
        expect(res.headers['access-control-allow-origin']).toBeUndefined();
        // the session was not touched: the same call without the origin still works
        await client.post(AUTH_URLS.signOut).expect(200);
    });

    it('lets a write from a trusted origin, and one with no Origin header, through', async () => {
        const client = await bootstrappedClient(createApp());

        const fromTrusted = await client.post(AUTH_URLS.signOut).set('Origin', trusted);
        expect(fromTrusted.status).toBe(200);
        expect(fromTrusted.headers['access-control-allow-credentials']).toBe('true');

        const bare = await bootstrappedClient(createApp());
        expect((await bare.post(AUTH_URLS.signOut)).status).toBe(200);
    });

    it('does not block a read from a foreign origin (the browser hides the answer)', async () => {
        const res = await request(createApp()).get(AUTH_URLS.csrf).set('Origin', foreign);

        expect(res.status).toBe(200);
        expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });
});
