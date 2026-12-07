// EBS-69, acceptance 2: the routes the app mounts are exactly the 41 pairs of the Confluence page
// (plus GET /health, which is tested apart), and every v1 pair has a v2 twin. The mounted routes
// come from the same `resolveMounts(mods)` that `scripts/verify/list-routes.mjs` uses, so this
// test and `map-check` read one source. `contract-check` compares ENDPOINTS with the saved page.
import type { Router } from 'express';
import { describe, expect, it } from 'vitest';
import { resolveMounts } from '../../core/loaders/mountRoutes.js';
import { mods } from '../../mods/index.js';
import { ENDPOINTS, V1, V2, pairKey } from './contract/endpoints.js';

function routesOf(prefix: string, router: Router): string[] {
    const out: string[] = [];
    for (const layer of router.stack as unknown as {
        route?: { path: string; methods: Record<string, boolean> };
    }[]) {
        if (!layer.route) continue;
        const path = `${prefix}${layer.route.path}`.replace(/(.)\/$/, '$1');
        for (const method of Object.keys(layer.route.methods))
            out.push(`${method.toUpperCase()} ${path}`);
    }
    return out;
}

const mounted = resolveMounts(mods).flatMap(({ path, router }) => routesOf(path, router));
const under = (version: string): string[] =>
    mounted.filter((r) => r.split(' ')[1]?.startsWith(`${version}/`)).sort();

describe('the 41-endpoint inventory', () => {
    it('lists 41 distinct method/path pairs', () => {
        expect(ENDPOINTS).toHaveLength(41);
        expect(new Set(ENDPOINTS.map(pairKey)).size).toBe(41);
    });

    it('is the set of mounted v1 routes: none missing, none extra', () => {
        const expected = ENDPOINTS.map((e) => `${e.method} ${V1}${e.path}`).sort();
        const actual = under(V1);
        expect(expected.filter((r) => !actual.includes(r))).toEqual([]);
        expect(actual.filter((r) => !expected.includes(r))).toEqual([]);
    });

    it('has a v2 twin for every v1 pair, and nothing else under v2', () => {
        const twins = ENDPOINTS.map((e) => `${e.method} ${V2}${e.path}`).sort();
        expect(under(V2)).toEqual(twins);
    });

    it('marks every write as a write (POST, PUT, PATCH, DELETE) and every read as GET', () => {
        for (const e of ENDPOINTS) expect(e.write).toBe(e.method !== 'GET');
    });
});
