import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { Router, type Request, type Response } from 'express';
import { createApp } from '../loaders/app.js';
import { requestId } from '../middleware/requestId.js';
import { exampleModule } from '../../mods/_example/index.js';
import { AUTH_URLS } from '../../mods/auth/rest/v1/paths.js';
import { bootstrappedClient } from '../../tests/sessionClient.js';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../tests/logCapture.js';
import type { AppModule } from '../../shared/shared.types.js';

let logs: LogCapture;
beforeEach(() => {
    logs = captureLogs();
});
afterEach(() => {
    logs.restore();
});

const finishedLines = (): Record<string, unknown>[] =>
    logs.entries().filter((e) => e.durationMs !== undefined);

describe('request log line', () => {
    it('has request ID, method, route template, status and duration, and no secrets', async () => {
        const sentinels = [
            'SENTINEL_QS',
            'SENTINEL_COOKIE',
            'SENTINEL_BEARER',
            'SENTINEL_CSRF',
            'SENTINEL_PASSWORD',
            'sentinel-user@example.com',
        ];

        const res = await request(createApp())
            .post(`${AUTH_URLS.register}?token=SENTINEL_QS`)
            .set('Cookie', 'hh.sid=SENTINEL_COOKIE')
            .set('Authorization', 'Bearer SENTINEL_BEARER')
            .set('X-CSRF-Token', 'SENTINEL_CSRF')
            .send({
                name: 'Log Probe',
                email: 'sentinel-user@example.com',
                password: 'SENTINEL_PASSWORD',
            });

        // The forged cookie and token fail the CSRF check; the line is still complete and clean
        expect(res.status).toBe(403);
        const [line, ...rest] = finishedLines();
        expect(rest).toHaveLength(0);
        expect(line).toMatchObject({
            method: 'POST',
            route: '(unmatched)', // stopped by the CSRF check before routing
            status: 403,
        });
        expect(typeof line?.durationMs).toBe('number');
        const requestIdLine = logs.lines().find((l) => l.includes('Request finished')) ?? '';
        expect(requestIdLine).toContain(`[${String(res.headers['x-request-id']).slice(0, 8)}]`);
        expectNoSentinels(logs.text(), sentinels);
        expect(logs.text()).not.toContain('?');
    });

    it('logs the template, not the id, for a route with a param', async () => {
        const id = '665f1c2e9b1d8a0012345678';

        await request(createApp({ mods: [exampleModule] })).get(`/api/v1/example/${id}`);

        expect(finishedLines()[0]).toMatchObject({
            method: 'GET',
            route: '/api/v1/example/:id',
        });
        expect(logs.text()).not.toContain(id);
    });

    it('logs (unmatched) for a path no route answers', async () => {
        const res = await request(createApp()).get('/api/v1/nope?secret=SENTINEL_QS3');

        expect(res.status).toBe(404);
        expect(finishedLines()[0]).toMatchObject({ route: '(unmatched)', status: 404 });
        expectNoSentinels(logs.text(), ['SENTINEL_QS3', '/nope']);
    });

    it('logs (unmatched) for an unsupported API version without the version', async () => {
        await request(createApp()).get('/api/v77/auth/register');

        expect(finishedLines()[0]).toMatchObject({ route: '(unmatched)', status: 404 });
        expect(logs.text()).not.toContain('v77');
    });

    it('logs one line per request, also when the request fails with 422', async () => {
        const client = await bootstrappedClient(createApp());
        logs.restore();
        logs = captureLogs(); // only the failing request, not the token request

        await client
            .post(AUTH_URLS.register)
            .send({ name: 'x', email: 'SENTINEL_BAD', password: 'x' });

        expect(finishedLines()).toHaveLength(1);
        expect(finishedLines()[0]).toMatchObject({ status: 422, route: '/api/v1/auth/register' });
        expect(logs.text()).not.toContain('SENTINEL_BAD');
    });
});

describe('X-Request-Id', () => {
    it('keeps a plain id from the client', async () => {
        const res = await request(createApp()).get('/health').set('X-Request-Id', 'client-id_1.2');

        expect(res.headers['x-request-id']).toBe('client-id_1.2');
    });

    it.each([
        ['an id with spaces', 'two words'],
        ['an id longer than 64 characters', 'a'.repeat(65)],
        ['an id that looks like a credential', 'Bearer abc'],
    ])('replaces %s with a generated one', async (_name, value) => {
        const res = await request(createApp()).get('/health').set('X-Request-Id', value);

        expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('replaces an id with a line break (the client library cannot send one, so call it directly)', () => {
        const headers: Record<string, string> = {};
        const req = { get: () => 'evil\nline' } as unknown as Request;
        const res = {
            setHeader: (name: string, value: string) => {
                headers[name] = value;
            },
        } as unknown as Response;

        requestId(req, res, () => undefined);

        expect(headers['X-Request-Id']).toMatch(/^[0-9a-f-]{36}$/);
    });
});

describe('error handler log', () => {
    function boomApp(thrown: unknown): ReturnType<typeof createApp> {
        const router = Router();
        router.get('/:id', () => {
            throw thrown;
        });
        const boom: AppModule = { name: 'boom', basePath: '/boom', routers: { v1: router } };
        return createApp({ mods: [boom] });
    }

    it('logs name and route for a 500 but not the message', async () => {
        const res = await request(boomApp(new Error('SENTINEL_DB mongodb://u:SENTINEL_PW@h'))).get(
            '/api/v1/boom/abc123',
        );

        expect(res.status).toBe(500);
        expect(res.body).toEqual({ message: 'Something went wrong.' });
        const unhandled = logs.entries().find((e) => 'error' in e);
        expect(unhandled).toMatchObject({
            error: { name: 'Error' },
            method: 'GET',
            route: '/api/v1/boom/:id',
        });
        expectNoSentinels(logs.text(), ['SENTINEL_DB', 'SENTINEL_PW', 'abc123']);
    });

    it('does not log a thrown database-style object raw', async () => {
        const thrown = {
            code: 12345,
            errmsg: 'SENTINEL_ERRMSG',
            keyValue: { email: 'sentinel-db@example.com' },
        };

        const res = await request(boomApp(thrown)).get('/api/v1/boom/1');

        expect(res.status).toBe(500);
        expect(logs.entries().find((e) => 'error' in e)).toMatchObject({
            error: { name: 'NonError', type: 'object' },
        });
        expectNoSentinels(logs.text(), ['SENTINEL_ERRMSG', 'sentinel-db@example.com']);
    });
});
