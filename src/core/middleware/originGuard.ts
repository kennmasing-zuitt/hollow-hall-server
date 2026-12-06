import type { NextFunction, Request, Response } from 'express';
import { ForbiddenError } from '../../shared/errors/AppError.js';
import { env } from '../config/env.js';

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// A browser sends Origin on every cross-origin write. When it names an origin we do not trust,
// stop the request before it reaches the session. A request with no Origin (curl, tests,
// server-to-server) passes: it still needs a valid CSRF token.
export function originGuard(req: Request, _res: Response, next: NextFunction): void {
    const origin = req.get('Origin');
    if (origin !== undefined && MUTATING.has(req.method) && !env.CORS_ORIGINS.includes(origin)) {
        throw new ForbiddenError('Origin not allowed.');
    }
    next();
}
