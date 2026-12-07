import { createHash } from 'node:crypto';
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

// Each caller builds its own, so register failures do not count against sign-in. A function, so
// a test can build a router with a low limit.
// 10 failed tries per 15 minutes per IP (EBS-105, Kenneth 2026-12-07: mobile users share IPs).
export const createAuthLimiter = (limit: number = env.AUTH_RATE_LIMIT_MAX) =>
    rateLimit({
        windowMs: 15 * 60_000,
        limit,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        skipSuccessfulRequests: true, // only failed attempts count
        message: tooMany,
    });

export const authLimiter = createAuthLimiter();

// Email lookup tells anyone whether an address has an account. authLimiter counts failures only,
// so it cannot slow enumeration: this one counts every request. A function, so a test can build
// a router with a low limit.
// 30 per 15 minutes per IP: confirmed 2026-12-07 (EBS-105).
export const createLookupLimiter = (limit: number = env.LOOKUP_RATE_LIMIT_MAX) =>
    rateLimit({
        windowMs: 15 * 60_000,
        limit,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: tooMany,
    });

// The booking detail is the only route that returns the ticket QR text, so a guesser must not be
// able to try references quickly. It counts every request, found or not (a 404 costs the same as a
// 200). A function, so a test can build a router with a low limit.
// 60 per 15 minutes per IP: confirmed 2026-12-07 (EBS-105).
export const createBookingLookupLimiter = (limit: number = env.BOOKING_LOOKUP_RATE_LIMIT_MAX) =>
    rateLimit({
        windowMs: 15 * 60_000,
        limit,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: tooMany,
    });

const HOUR_MS = 60 * 60_000;

// Forgot-password, per IP: counts every request, whatever the email (ticket: 10 per IP per hour).
export const createForgotPasswordIpLimiter = (limit: number = env.FORGOT_PASSWORD_IP_LIMIT) =>
    rateLimit({
        windowMs: HOUR_MS,
        limit,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: tooMany,
    });

// Forgot-password, per email (3 per hour). It runs after `validate`, so the email is already
// trimmed and lowercased, and it counts known and unknown addresses alike: the 429 cannot tell
// them apart. The key is a hash, so the store holds no address.
export const createForgotPasswordEmailLimiter = (limit: number = env.FORGOT_PASSWORD_EMAIL_LIMIT) =>
    rateLimit({
        windowMs: HOUR_MS,
        limit,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: tooMany,
        keyGenerator: (req) => {
            const { email } = req.validatedData as { email: string };
            return createHash('sha256').update(email).digest('hex');
        },
    });

const ENQUIRY_TOO_MANY = { message: 'Too many enquiries. Try again in an hour.' };

// POST /enquiries, per signed-in account (EBS-105: 5 per hour). It runs after `authenticate`, so
// `req.user` is set and the key is never the IP: two buyers behind one address do not share a
// budget. It counts every request that reaches it, valid or not. A function, so a test can build
// a router with a low limit.
export const createEnquiryLimiter = (limit: number = env.ENQUIRY_RATE_LIMIT_MAX) =>
    rateLimit({
        windowMs: HOUR_MS,
        limit,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: ENQUIRY_TOO_MANY,
        keyGenerator: (req) => {
            const id = req.user?.id;
            if (!id) throw new Error('Enquiry limiter needs a signed-in user.');
            return `user:${id}`;
        },
    });
