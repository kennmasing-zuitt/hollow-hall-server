import { describe, expect, it } from 'vitest';
import { DEV_SESSION_SECRET } from '../config/session.constants.js';
import {
    SESSION_COOKIE_NAME,
    SESSION_TTL_MS,
    sessionCookieFlags,
    sessionOptions,
    sessionSecrets,
    validateSessionConfig,
    type SessionConfigInput,
} from '../config/session.js';
import { env } from '../config/env.js';
import { MemoryStore } from 'express-session';

const GOOD_SECRET = 'production-secret-SENTINEL-0123456789abcdef';
const production: SessionConfigInput = {
    NODE_ENV: 'production',
    SESSION_SECRET: GOOD_SECRET,
    SESSION_COOKIE_SECURE: true,
    TRUST_PROXY: 1,
    CORS_ORIGINS: ['https://hollowhall.masings.com'],
};

describe('validateSessionConfig', () => {
    it('accepts a safe production setup', () => {
        expect(() => validateSessionConfig(production)).not.toThrow();
    });

    it('does not check development and test', () => {
        const loose = {
            ...production,
            SESSION_SECRET: DEV_SESSION_SECRET,
            SESSION_COOKIE_SECURE: false,
            TRUST_PROXY: 0,
            CORS_ORIGINS: ['*'],
        };
        expect(() => validateSessionConfig({ ...loose, NODE_ENV: 'development' })).not.toThrow();
        expect(() => validateSessionConfig({ ...loose, NODE_ENV: 'test' })).not.toThrow();
    });

    it.each<[string, Partial<SessionConfigInput>]>([
        ['SESSION_COOKIE_SECURE', { SESSION_COOKIE_SECURE: false }],
        ['TRUST_PROXY', { TRUST_PROXY: 0 }],
        ['SESSION_SECRET', { SESSION_SECRET: DEV_SESSION_SECRET }],
        ['CORS_ORIGINS', { CORS_ORIGINS: ['*'] }],
        ['CORS_ORIGINS', { CORS_ORIGINS: ['http://hollowhall.masings.com'] }],
        [
            'CORS_ORIGINS',
            { CORS_ORIGINS: ['https://hollowhall.masings.com', 'http://localhost:5173'] },
        ],
    ])('refuses a bad %s in production and names only the variable', (name, change) => {
        let message = '';
        try {
            validateSessionConfig({ ...production, ...change });
        } catch (err) {
            message = (err as Error).message;
        }

        expect(message).toContain(name);
        expect(message).not.toContain(DEV_SESSION_SECRET);
        expect(message).not.toContain(GOOD_SECRET);
        expect(message).not.toContain('localhost');
    });

    it('lists every problem at once', () => {
        expect(() =>
            validateSessionConfig({ ...production, SESSION_COOKIE_SECURE: false, TRUST_PROXY: 0 }),
        ).toThrow(/SESSION_COOKIE_SECURE.*TRUST_PROXY/);
    });
});

describe('session options', () => {
    it('use hh.sid, a 7-day httpOnly Secure SameSite=Lax cookie, and no rolling', () => {
        const options = sessionOptions(new MemoryStore());

        expect(options.name).toBe(SESSION_COOKIE_NAME);
        expect(SESSION_COOKIE_NAME).toBe('hh.sid');
        expect(options.cookie).toMatchObject({
            httpOnly: true,
            secure: true,
            sameSite: 'lax',
            maxAge: 7 * 24 * 60 * 60 * 1000,
        });
        expect(SESSION_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000);
        expect(options.resave).toBe(false);
        expect(options.saveUninitialized).toBe(false);
        expect(options.rolling).toBe(false);
        expect(sessionCookieFlags()).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/' });
    });

    it('trusts one proxy hop and signs with the current secret first', () => {
        expect(env.TRUST_PROXY).toBe(1);
        expect(sessionSecrets()[0]).toBe(env.SESSION_SECRET);
    });
});
