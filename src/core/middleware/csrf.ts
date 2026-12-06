import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { CsrfError } from '../../shared/errors/AppError.js';

export const CSRF_HEADER = 'X-CSRF-Token';
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const newCsrfToken = (): string => randomBytes(32).toString('base64url');

// The token of this session. A visitor with no session gets an anonymous one here; the token is
// kept in the session (never in a cookie of its own) and stays the same until the session is
// replaced at sign-in, registration or sign-out.
export function issueCsrfToken(req: Request): string {
    req.session.csrfToken ??= newCsrfToken();
    return req.session.csrfToken;
}

function sameToken(expected: string, given: string): boolean {
    const a = Buffer.from(expected);
    const b = Buffer.from(given);
    return a.length === b.length && timingSafeEqual(a, b);
}

// Every POST, PUT, PATCH and DELETE needs the header, auth routes included.
export function requireCsrf(req: Request, _res: Response, next: NextFunction): void {
    if (!MUTATING.has(req.method)) {
        next();
        return;
    }
    const expected = req.session?.csrfToken;
    const given = req.get(CSRF_HEADER);
    if (!expected || !given || !sameToken(expected, given)) throw new CsrfError();
    next();
}
