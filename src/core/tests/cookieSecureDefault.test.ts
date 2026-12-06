import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const script = resolve(import.meta.dirname, 'fixtures/printCookieSecure.ts');
const root = resolve(import.meta.dirname, '../../..');

const production: Record<string, string> = {
    NODE_ENV: 'production',
    MONGO_URI: 'mongodb://localhost:27017/hollow-hall-check-test?replicaSet=rs0',
    SESSION_SECRET: 'check-only-secret-0123456789abcdef0123456789',
    CORS_ORIGINS: 'https://hh.test',
    SMTP_HOST: 'smtp.relay.test',
    SMTP_USER: 'check-user',
    SMTP_PASS: 'check-pass',
};

// A clean environment: nothing from the test run (its NODE_ENV, SESSION_COOKIE_SECURE) leaks in.
function load(overrides: Record<string, string>): Promise<string> {
    return new Promise((done) => {
        execFile(
            process.execPath,
            ['--import', 'tsx', script],
            { cwd: root, env: { ...production, ...overrides } },
            (_err, stdout) => done(stdout.trim()),
        );
    });
}

describe('SESSION_COOKIE_SECURE default', () => {
    it('is true in production', async () => {
        expect(await load({})).toBe('secure=true');
    });

    it('is false in development, so a plain-http local API can set its cookie', async () => {
        expect(await load({ NODE_ENV: 'development' })).toBe('secure=false');
    });

    it('can be set to true in development (local https)', async () => {
        expect(await load({ NODE_ENV: 'development', SESSION_COOKIE_SECURE: 'true' })).toBe(
            'secure=true',
        );
    });
});
