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
