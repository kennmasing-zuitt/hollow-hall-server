import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { Router } from 'express';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { bootstrappedClient } from '../../tests/sessionClient.js';
import { createApp } from '../loaders/app.js';
import type { AppModule } from '../../shared/shared.types.js';

const routerReturning = (body: Record<string, string>, path = '/'): Router => {
    const router = Router();
    router.get(path, (_req, res) => void res.json(body));
    return router;
};

const ping = (routers: AppModule['routers']): AppModule => ({
    name: 'ping',
    basePath: '/ping',
    routers,
});

describe('version fallback', () => {
    it('serves a v1-only module under /api/v1 and /api/v2 with the v1 body', async () => {
        const app = createApp({ mods: [ping({ v1: routerReturning({ from: 'v1' }) })] });

        const v1 = await request(app).get('/api/v1/ping');
        const v2 = await request(app).get('/api/v2/ping');

        expect(v1.status).toBe(200);
        expect(v1.body).toEqual({ from: 'v1' });
        expect(v2.status).toBe(200);
        expect(v2.body).toEqual({ from: 'v1' });
    });

    it('lets an explicit v2 router override the fallback', async () => {
        const app = createApp({
            mods: [
                ping({ v1: routerReturning({ from: 'v1' }), v2: routerReturning({ from: 'v2' }) }),
            ],
        });

        const v1 = await request(app).get('/api/v1/ping');
        const v2 = await request(app).get('/api/v2/ping');

        expect(v1.body).toEqual({ from: 'v1' });
        expect(v2.body).toEqual({ from: 'v2' });
    });

    it('falls back for the real auth module: POST /api/v2/auth/register {} is 422 like v1', async () => {
        const client = await bootstrappedClient(createApp());

        const v1 = await client.post('/api/v1/auth/register').send({});
        const v2 = await client.post('/api/v2/auth/register').send({});

        expect(v1.status).toBe(422);
        expect(v2.status).toBe(422);
        expect(v2.body).toEqual(v1.body);
    });
});

describe('unsupported and unknown paths', () => {
    it.each(['/api/v3/auth/register', '/api/v99/x', '/api/v3'])(
        'GET %s is 404 "Unsupported API version." without echoing the version',
        async (path) => {
            const res = await request(createApp()).get(path);

            expect(res.status).toBe(404);
            expect(res.body).toEqual({ message: 'Unsupported API version.' });
            expect(res.text).not.toMatch(/v3|v99/);
        },
    );

    it.each(['/api/v1/nope', '/api/nope', '/api/v2/nope', '/api/version1/x'])(
        'GET %s keeps the generic 404 "Not found."',
        async (path) => {
            const res = await request(createApp()).get(path);

            expect(res.status).toBe(404);
            expect(res.body).toEqual({ message: 'Not found.' });
        },
    );
});

describe('health', () => {
    it('answers GET /health with 200 and is not under the API prefix', async () => {
        const app = createApp();

        const health = await request(app).get('/health');
        const v1 = await request(app).get('/api/v1/health');
        const bare = await request(app).get('/api/health');

        expect(health.status).toBe(200);
        expect(health.body).toEqual({ status: 'ok' });
        expect(v1.status).toBe(404);
        expect(bare.status).toBe(404);
    });
});

describe('start-up checks', () => {
    it('createApp throws on a bad router key before serving', () => {
        const bad = ping({ v1: Router(), v3: Router() } as AppModule['routers']);

        expect(() => createApp({ mods: [bad] })).toThrow(/Module "ping".*"v3"/);
    });

    it('a static path registered before /:id answers on its own path', async () => {
        const router = Router();
        router.get('/mine', (_req, res) => void res.json({ hit: 'mine' }));
        router.get('/:id', (req, res) => void res.json({ hit: 'id', id: req.params.id }));
        const app = createApp({
            mods: [{ name: 'x', basePath: '/x', routers: { v1: router } }],
        });

        const mine = await request(app).get('/api/v1/x/mine');
        const other = await request(app).get('/api/v1/x/42');

        expect(mine.body).toEqual({ hit: 'mine' });
        expect(other.body).toEqual({ hit: 'id', id: '42' });
    });
});

describe('services and repositories stay version-neutral', () => {
    const modsDir = join(import.meta.dirname, '..', '..', 'mods');
    const files = (dir: string): string[] =>
        readdirSync(dir).flatMap((name) => {
            const full = join(dir, name);
            return statSync(full).isDirectory() ? files(full) : [full];
        });

    it('no file under service/ or db/ imports from rest/ or a version folder', () => {
        const offenders = readdirSync(modsDir)
            .flatMap((m) => ['service', 'db'].map((d) => join(modsDir, m, d)))
            .filter((dir) => {
                try {
                    return statSync(dir).isDirectory();
                } catch {
                    return false;
                }
            })
            .flatMap(files)
            .filter((f) => f.endsWith('.ts'))
            .filter((f) => /from\s+['"][^'"]*\/(rest|v\d+)\//.test(readFileSync(f, 'utf8')));

        expect(offenders).toEqual([]);
    });
});
