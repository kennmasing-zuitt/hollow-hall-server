import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { Router } from 'express';
import { bootstrappedClient } from '../../tests/sessionClient.js';
import { createApp } from '../loaders/app.js';
import { AUTH_URLS } from '../../mods/auth/rest/v1/paths.js';
import type { AppModule } from '../../shared/shared.types.js';

const api = () => request(createApp());

describe('product app', () => {
    it('answers GET /health with 200', async () => {
        const res = await api().get('/health');

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ status: 'ok' });
    });

    it('no longer lists users: GET /api/v1/users is 404', async () => {
        const res = await api().get('/api/v1/users');

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ message: 'Not found.' });
    });

    it('does not mount the example template: POST /api/v1/example is 404', async () => {
        const client = await bootstrappedClient(createApp());
        const res = await client.post('/api/v1/example').send({ firstName: 'A', lastName: 'B' });

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ message: 'Not found.' });
    });

    it('answers an unknown route with 404 { message } and no URL echo', async () => {
        const res = await api().get('/api/v1/nope');

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ message: 'Not found.' });
    });

    it('answers malformed JSON with 400 and no stack trace', async () => {
        const res = await api()
            .post(AUTH_URLS.register)
            .set('Content-Type', 'application/json')
            .send('{"name": ');

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ message: 'Invalid JSON body.' });
        expect(res.text).not.toMatch(/at .*\.(js|ts)/);
    });

    it('answers a body over 1 MB with 413', async () => {
        const res = await api()
            .post(AUTH_URLS.register)
            .send({ name: 'x'.repeat(1_100_000) });

        expect(res.status).toBe(413);
        expect(res.body).toEqual({ message: 'Request body too large.' });
    });
});

describe('unexpected errors', () => {
    it('become 500 { message } without the internal message', async () => {
        const router = Router();
        router.get('/', () => {
            throw new Error('secret connection string mongodb://user:pass@host');
        });
        const boom: AppModule = { name: 'boom', basePath: '/boom', routers: { v1: router } };

        const res = await request(createApp({ mods: [boom] })).get('/api/v1/boom');

        expect(res.status).toBe(500);
        expect(res.body).toEqual({ message: 'Something went wrong.' });
        expect(res.text).not.toContain('secret');
    });
});
