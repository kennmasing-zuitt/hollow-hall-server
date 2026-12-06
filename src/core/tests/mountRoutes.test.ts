import { describe, it, expect } from 'vitest';
import { Router } from 'express';
import { isApiVersion } from '../config/api.js';
import { resolveMounts, validateModules } from '../loaders/mountRoutes.js';
import type { AppModule } from '../../shared/shared.types.js';

const routerWith = (...routes: [method: 'get' | 'post', path: string][]): Router => {
    const router = Router();
    for (const [method, path] of routes) router[method](path, (_req, res) => void res.end());
    return router;
};

const mod = (name: string, routers: Record<string, Router>, basePath = `/${name}`): AppModule =>
    ({ name, basePath, routers }) as AppModule;

describe('validateModules', () => {
    it('rejects an unknown router key and names the module and the key', () => {
        expect(() => validateModules([mod('pets', { v1: Router(), v3: Router() })])).toThrow(
            /Module "pets".*"v3"/,
        );
        expect(() => validateModules([mod('pets', { v1: Router(), beta: Router() })])).toThrow(
            /Module "pets".*"beta"/,
        );
    });

    it('rejects a module that has only v2', () => {
        expect(() => validateModules([mod('pets', { v2: Router() })])).toThrow(
            'Module "pets" has no v1 router.',
        );
    });

    it('rejects two modules with the same base path', () => {
        expect(() =>
            validateModules([
                mod('a', { v1: Router() }, '/same'),
                mod('b', { v1: Router() }, '/same'),
            ]),
        ).toThrow(/"a" and "b" share the base path "\/same"/);
    });

    it('rejects GET /:id registered before GET /mine', () => {
        const router = routerWith(['get', '/:id'], ['get', '/mine']);

        expect(() => validateModules([mod('pets', { v1: router })])).toThrow(
            /GET \/mine is registered after \/:id/,
        );
    });

    it('rejects a param path that captures a longer static path (/:id/x before /mine/x)', () => {
        const router = routerWith(['get', '/:id/x'], ['get', '/mine/x']);

        expect(() => validateModules([mod('pets', { v1: router })])).toThrow(/\/mine\/x/);
    });

    it('accepts /mine before /:id', () => {
        const router = routerWith(['get', '/mine'], ['get', '/:id']);

        expect(() => validateModules([mod('pets', { v1: router })])).not.toThrow();
    });

    it('accepts POST /mine after GET /:id (different method)', () => {
        const router = routerWith(['get', '/:id'], ['post', '/mine']);

        expect(() => validateModules([mod('pets', { v1: router })])).not.toThrow();
    });

    it('accepts a v2 router that is valid next to v1', () => {
        expect(() => validateModules([mod('pets', { v1: Router(), v2: Router() })])).not.toThrow();
    });
});

describe('resolveMounts', () => {
    it('serves v2 from the v1 router when the module has no v2 router', () => {
        const v1 = Router();

        const mounts = resolveMounts([mod('pets', { v1 })]);

        expect(mounts.map((m) => [m.path, m.servedBy])).toEqual([
            ['/api/v1/pets', 'v1'],
            ['/api/v2/pets', 'v1'],
        ]);
        expect(mounts[1]?.router).toBe(v1);
    });

    it('uses the own v2 router when there is one', () => {
        const v1 = Router();
        const v2 = Router();

        const mounts = resolveMounts([mod('pets', { v1, v2 })]);

        expect(mounts.map((m) => [m.version, m.servedBy])).toEqual([
            ['v1', 'v1'],
            ['v2', 'v2'],
        ]);
        expect(mounts[1]?.router).toBe(v2);
    });
});

describe('isApiVersion', () => {
    it('accepts only members of API_VERSIONS', () => {
        expect(isApiVersion('v1')).toBe(true);
        expect(isApiVersion('v2')).toBe(true);
        expect(isApiVersion('v3')).toBe(false);
        expect(isApiVersion('beta')).toBe(false);
        expect(isApiVersion(1)).toBe(false);
        expect(isApiVersion(undefined)).toBe(false);
    });
});
