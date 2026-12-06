import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const script = resolve(import.meta.dirname, 'fixtures/loadEnv.ts');
const root = resolve(import.meta.dirname, '../../../..');

const production: Record<string, string> = {
    NODE_ENV: 'production',
    MONGO_URI: 'mongodb://localhost:27017/hollow-hall-check-test?replicaSet=rs0',
    SESSION_SECRET: 'check-only-secret-0123456789abcdef0123456789',
    CORS_ORIGINS: 'https://hh.test',
    SMTP_HOST: 'smtp.relay.test',
    SMTP_USER: 'SENTINEL-USER-ebs72',
    SMTP_PASS: 'SENTINEL-PASS-ebs72',
};

function load(overrides: Record<string, string | undefined>): Promise<{
    code: number | null;
    stdout: string;
    stderr: string;
}> {
    // A clean environment: nothing from the test run (its MONGO_URI, NODE_ENV) leaks in.
    const childEnv: Record<string, string> = {};
    for (const [key, value] of Object.entries({ ...production, ...overrides })) {
        if (value !== undefined) childEnv[key] = value;
    }
    return new Promise((done) => {
        execFile(
            process.execPath,
            ['--import', 'tsx', script],
            { cwd: root, env: childEnv },
            (err, stdout, stderr) => {
                const code = err ? ((err as { code?: number }).code ?? 1) : 0;
                done({ code, stdout, stderr });
            },
        );
    });
}

describe('email settings at boot (production)', () => {
    it('starts when every SMTP setting is present', async () => {
        const out = await load({});

        expect(out.code).toBe(0);
        expect(out.stdout).toContain('loaded');
    });

    it('stops and names SMTP_PASS when it is missing, without printing any value', async () => {
        const out = await load({ SMTP_PASS: undefined });

        expect(out.code).toBe(1);
        expect(out.stderr).toContain('SMTP_PASS');
        expect(`${out.stdout}${out.stderr}`).not.toContain('SENTINEL');
    });

    it('stops and names SMTP_PORT when it is invalid, without echoing the value', async () => {
        const out = await load({ SMTP_PORT: 'SENTINEL-PORT-ebs72' });

        expect(out.code).toBe(1);
        expect(out.stderr).toContain('SMTP_PORT');
        expect(`${out.stdout}${out.stderr}`).not.toContain('SENTINEL');
    });

    it.each(['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS'])(
        'stops and names %s when it is empty or blank, without printing any value',
        async (name) => {
            for (const value of ['', '   ']) {
                const out = await load({ [name]: value });

                expect(out.code).toBe(1);
                expect(out.stderr).toContain(name);
                expect(`${out.stdout}${out.stderr}`).not.toContain('SENTINEL');
            }
        },
    );

    it('stops when the host is missing', async () => {
        const out = await load({ SMTP_HOST: undefined });

        expect(out.code).toBe(1);
        expect(out.stderr).toContain('SMTP_HOST');
    });
});

describe('email settings outside production', () => {
    it('boots without SMTP settings', async () => {
        const out = await load({
            NODE_ENV: 'test',
            SMTP_HOST: undefined,
            SMTP_USER: undefined,
            SMTP_PASS: undefined,
        });

        expect(out.code).toBe(0);
    });
});
