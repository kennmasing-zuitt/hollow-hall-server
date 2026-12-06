import type { Router } from 'express';
import { API_VERSIONS, isApiVersion, versionPrefix, type ApiVersion } from '../config/api.js';
import type { AppModule } from '../../shared/shared.types.js';

export interface Mount {
    version: ApiVersion;
    path: string;
    router: Router;
    // The version whose router answers. Differs from `version` when the module has no router of
    // its own for it and falls back to the nearest earlier one.
    servedBy: ApiVersion;
}

interface RouteLayer {
    route?: { path: unknown; methods: Record<string, boolean> };
}

const segments = (path: string): string[] => path.split('/').filter(Boolean);
const isParam = (segment: string): boolean => segment.startsWith(':');

// `earlier` captures `later` when every segment matches or is a param, and at least one param
// sits where `later` has a literal (`/:id` before `/mine`).
function shadows(earlier: string[], later: string[]): boolean {
    if (earlier.length !== later.length) return false;
    let captures = false;
    for (const [i, segment] of earlier.entries()) {
        const other = later[i] as string;
        if (isParam(segment) && !isParam(other)) captures = true;
        else if (segment !== other && !isParam(segment)) return false;
    }
    return captures;
}

function checkRouteOrder(mod: AppModule, version: string, router: Router): void {
    const seen: { method: string; segments: string[]; path: string }[] = [];
    for (const layer of router.stack as unknown as RouteLayer[]) {
        if (!layer.route || typeof layer.route.path !== 'string') continue;
        const path = layer.route.path;
        for (const method of Object.keys(layer.route.methods)) {
            const here = segments(path);
            const hit = seen.find((s) => s.method === method && shadows(s.segments, here));
            if (hit) {
                throw new Error(
                    `Module "${mod.name}" (${version}): ${method.toUpperCase()} ${path} is registered after ${hit.path}, which would capture it. Register static paths first.`,
                );
            }
            seen.push({ method, segments: here, path });
        }
    }
}

// Start-up check. Throws a plain Error (a programming mistake, not an HTTP error).
export function validateModules(mods: AppModule[]): void {
    const bases = new Map<string, string>();
    for (const mod of mods) {
        const other = bases.get(mod.basePath);
        if (other !== undefined) {
            throw new Error(
                `Modules "${other}" and "${mod.name}" share the base path "${mod.basePath}".`,
            );
        }
        bases.set(mod.basePath, mod.name);

        for (const [key, router] of Object.entries(mod.routers)) {
            if (!isApiVersion(key)) {
                throw new Error(
                    `Module "${mod.name}" has a router for "${key}", which is not in API_VERSIONS (${API_VERSIONS.join(', ')}).`,
                );
            }
            checkRouteOrder(mod, key, router);
        }
        if (!mod.routers.v1) {
            throw new Error(`Module "${mod.name}" has no v1 router.`);
        }
    }
}

// One mount per version and module, in API_VERSIONS order. A missing router uses the nearest
// earlier version's router.
export function resolveMounts(mods: AppModule[]): Mount[] {
    const mounts: Mount[] = [];
    for (const [index, version] of API_VERSIONS.entries()) {
        for (const mod of mods) {
            const servedBy = API_VERSIONS.slice(0, index + 1)
                .reverse()
                .find((v) => mod.routers[v]);
            const router = servedBy ? mod.routers[servedBy] : undefined;
            if (!servedBy || !router) {
                throw new Error(`Module "${mod.name}" has no router for ${version} or earlier.`);
            }
            mounts.push({ version, path: versionPrefix(version) + mod.basePath, router, servedBy });
        }
    }
    return mounts;
}
