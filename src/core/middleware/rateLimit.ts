import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';

const tooMany = { message: 'Too many requests. Try again later.' };

export const apiLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: env.API_RATE_LIMIT_MAX,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: tooMany,
});

export const authLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: env.AUTH_RATE_LIMIT_MAX,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skipSuccessfulRequests: true, // only failed attempts count
    message: tooMany,
});

// Email lookup tells anyone whether an address has an account. authLimiter counts failures only,
// so it cannot slow enumeration: this one counts every request. A function, so a test can build
// a router with a low limit.
// TODO(EBS-55): Kenneth confirms the threshold (30 per 15 minutes per IP is the default).
export const createLookupLimiter = (limit: number = env.LOOKUP_RATE_LIMIT_MAX) =>
    rateLimit({
        windowMs: 15 * 60_000,
        limit,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: tooMany,
    });
