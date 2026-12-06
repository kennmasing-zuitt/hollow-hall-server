import type { Request, Response, NextFunction } from 'express';
import { logger } from '../logger.js';
import { requestContext } from '../requestContext.js';

export const UNMATCHED_ROUTE = '(unmatched)';

// Express restores `req.baseUrl` when a route passes an error on, so after a 4xx or 5xx the
// template cannot be rebuilt from `req`. The router assigns `req.route` right after it sets
// `req.baseUrl` for the matching route, so the template is taken at that moment.
const templates = new WeakMap<Request, string>();

function trackRoute(req: Request): void {
    let current: unknown;
    Object.defineProperty(req, 'route', {
        configurable: true,
        enumerable: true,
        get: () => current,
        set: (route: unknown) => {
            current = route;
            const path = (route as { path?: unknown } | null | undefined)?.path;
            if (typeof path === 'string') templates.set(req, `${req.baseUrl}${path}`);
        },
    });
}

// The route as written in code (`/api/v1/example/:id`), never the real URL: ids, tokens and
// query strings stay out of the log. A request that no route answered has no template.
// Module base paths must not contain `:params`: `baseUrl` holds the real value.
export function routeTemplate(req: Request): string {
    return templates.get(req) ?? UNMATCHED_ROUTE;
}

// One line per request, written when the response ends: request ID, method, route, status and
// duration. It never reads the URL, query string, headers, body, IP address or user agent.
export function requestLogger(req: Request, res: Response, next: NextFunction): void {
    trackRoute(req);
    const start = performance.now();
    const requestId = requestContext.getStore()?.requestId;
    const { method } = req;
    let logged = false;

    function write(message: string, extra: Record<string, unknown> = {}): void {
        if (logged) return;
        logged = true;
        const status = res.statusCode;
        const level = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
        logger.log(level, message, {
            requestId,
            method,
            route: routeTemplate(req),
            status,
            durationMs: Math.round(performance.now() - start),
            ...extra,
        });
    }

    res.on('finish', () => write('Request finished'));
    // `close` without `finish`: the client left before the response ended
    res.on('close', () => write('Request aborted', { aborted: true }));

    next();
}
