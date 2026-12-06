import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { env } from '../../core/config/env.js';
import { UserModel } from '../../mods/users/db/user.model.js';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../tests/logCapture.js';
import { insertUser } from '../../tests/fixtures/index.js';
import { changeRole, parseAdminRoleArgs } from '../adminRoleCommand.js';

const roleOf = async (id: unknown) => (await UserModel.findById(id).lean())?.role;

describe('parseAdminRoleArgs', () => {
    it('reads --email, and --revoke turns it into a customer', () => {
        expect(parseAdminRoleArgs(['--email', ' Ana@Example.com '])).toEqual({
            ok: true,
            email: 'ana@example.com',
            role: 'admin',
        });
        expect(parseAdminRoleArgs(['--email', 'a@example.com', '--revoke'])).toEqual({
            ok: true,
            email: 'a@example.com',
            role: 'customer',
        });
        expect(parseAdminRoleArgs(['--revoke', '--email', 'a@example.com'])).toMatchObject({
            ok: true,
            role: 'customer',
        });
    });

    it.each([[[]], [['--revoke']], [['--email']], [['--email', '--revoke']], [['a@example.com']]])(
        'refuses %j: no --email',
        (argv) => {
            const parsed = parseAdminRoleArgs(argv);

            expect(parsed.ok).toBe(false);
            expect(parsed.ok === false && parsed.message).toMatch(/--email/);
        },
    );
});

describe('changeRole', () => {
    const sentinel = 'sentinel-admin-ebs55@example.com';
    let logs: LogCapture;
    beforeEach(() => {
        logs = captureLogs();
    });
    afterEach(() => {
        logs.restore();
    });

    it('grants admin, then revokes it, and moves updatedAt', async () => {
        const user = await insertUser({ email: sentinel });
        const before = (await UserModel.findById(user._id).lean())!.updatedAt;

        const granted = await changeRole({ ok: true, email: sentinel, role: 'admin' });
        expect(granted.ok).toBe(true);
        expect(await roleOf(user._id)).toBe('admin');
        expect((await UserModel.findById(user._id).lean())!.updatedAt.getTime()).toBeGreaterThan(
            before.getTime(),
        );

        const revoked = await changeRole({ ok: true, email: sentinel, role: 'customer' });
        expect(revoked.ok).toBe(true);
        expect(await roleOf(user._id)).toBe('customer');
    });

    it('refuses an unknown email and changes nobody', async () => {
        const other = await insertUser();

        const result = await changeRole({ ok: true, email: 'nobody@example.com', role: 'admin' });

        expect(result).toEqual({ ok: false, message: expect.stringMatching(/No user/) });
        expect(await roleOf(other._id)).toBe('customer');
    });

    it('logs and prints the user id, never the email', async () => {
        const user = await insertUser({ email: sentinel });

        const granted = await changeRole({ ok: true, email: sentinel, role: 'admin' });
        const missing = await changeRole({ ok: true, email: `x${sentinel}`, role: 'admin' });

        expect(granted.message).toContain(String(user._id));
        expect(logs.text()).toContain('User role changed');
        expect(logs.entries().some((e) => e['userId'] === String(user._id))).toBe(true);
        expectNoSentinels(`${logs.text()}\n${granted.message}\n${missing.message}`, [
            sentinel,
            `x${sentinel}`,
        ]);
    });
});

// The real script, started in its own process: it must stop before it connects.
describe('admin:grant script', () => {
    const run = promisify(execFile);

    it('exits 1 without --email, and does not connect', async () => {
        const result = await run(
            process.execPath,
            ['--import', 'tsx', 'src/scripts/adminRole.ts'],
            {
                env: {
                    NODE_ENV: 'test',
                    MONGO_URI: env.MONGO_URI,
                },
                timeout: 30_000,
            },
        ).then(
            (done) => ({ code: 0, out: `${done.stdout}${done.stderr}` }),
            (err: { code: number; stdout: string; stderr: string }) => ({
                code: err.code,
                out: `${err.stdout}${err.stderr}`,
            }),
        );

        expect(result.code).toBe(1);
        expect(result.out).toContain('Missing --email');
        expect(result.out).not.toContain('MongoDB connected');
    });
});
