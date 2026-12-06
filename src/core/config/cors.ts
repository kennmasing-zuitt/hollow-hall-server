import type { CorsOptions } from 'cors';
import { env } from './env.js';

export const corsOptions: CorsOptions = {
    origin(origin, callback) {
        // Allow tools with no Origin header (curl, Postman, server-to-server). An untrusted origin
        // gets no CORS headers, so the browser blocks the reply. The request itself is not an error
        // here: originGuard rejects untrusted mutating requests.
        callback(null, !origin || env.CORS_ORIGINS.includes(origin));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'Idempotency-Key'],
    exposedHeaders: ['RateLimit', 'RateLimit-Policy', 'Retry-After'],
    maxAge: 600,
};
