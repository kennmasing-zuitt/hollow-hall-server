import type { CookieOptions } from 'express';
import type { SessionOptions, Store } from 'express-session';
import { env } from './env.js';
import { DEV_SESSION_SECRET, SESSION_COOKIE_NAME, SESSION_TTL_MS } from './session.constants.js';

export { SESSION_COOKIE_NAME, SESSION_TTL_MS };

// The one set of cookie flags: sign-in sets the cookie with them and sign-out clears it with them.
export function sessionCookieFlags(): CookieOptions {
    return { httpOnly: true, secure: env.SESSION_COOKIE_SECURE, sameSite: 'lax', path: '/' };
}

// `secret` lists the signing secret first. Older ones only verify (rotation).
export function sessionSecrets(): string[] {
    return env.SESSION_SECRET_PREVIOUS
        ? [env.SESSION_SECRET, env.SESSION_SECRET_PREVIOUS]
        : [env.SESSION_SECRET];
}

export function sessionOptions(store: Store): SessionOptions {
    return {
        name: SESSION_COOKIE_NAME,
        secret: sessionSecrets(),
        store,
        resave: false,
        saveUninitialized: false, // an anonymous visitor gets a session only when GET /auth/csrf makes one
        rolling: false, // a fixed 7 days from sign-in; the store touches the doc at most once a day
        cookie: { ...sessionCookieFlags(), maxAge: SESSION_TTL_MS },
    };
}

export interface SessionConfigInput {
    NODE_ENV: string;
    SESSION_SECRET: string;
    SESSION_COOKIE_SECURE: boolean;
    TRUST_PROXY: number;
    CORS_ORIGINS: string[];
}

// Start-up check. Production refuses settings that weaken the cookie. The messages name the
// variable and never its value.
export function validateSessionConfig(config: SessionConfigInput = env): void {
    if (config.NODE_ENV !== 'production') return;
    const problems: string[] = [];
    if (!config.SESSION_COOKIE_SECURE) problems.push('SESSION_COOKIE_SECURE must be true');
    if (config.TRUST_PROXY < 1) problems.push('TRUST_PROXY must be at least 1');
    if (config.SESSION_SECRET === DEV_SESSION_SECRET) {
        problems.push('SESSION_SECRET must not be the development default');
    }
    if (config.CORS_ORIGINS.some((origin) => origin === '*' || !origin.startsWith('https://'))) {
        problems.push('CORS_ORIGINS must list https:// origins only, no "*"');
    }
    if (problems.length > 0) {
        throw new Error(`Unsafe session configuration in production: ${problems.join('; ')}.`);
    }
}
