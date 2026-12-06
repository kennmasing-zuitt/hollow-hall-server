import { describe, expect, it } from 'vitest';
import { verifySmtp } from '../index.js';
import { startMailCatcher } from './mailCatcher.js';
import { catcherConfig } from './fixtures.js';

describe('verifySmtp', () => {
    it('is ok against a server that answers', async () => {
        const catcher = await startMailCatcher();
        try {
            await expect(verifySmtp(catcherConfig(catcher.port))).resolves.toEqual({ ok: true });
        } finally {
            await catcher.stop();
        }
    });

    it('gives only a code for a closed port, never the host or the login', async () => {
        const catcher = await startMailCatcher();
        await catcher.stop();

        const result = await verifySmtp(
            catcherConfig(catcher.port, {
                user: 'SENTINEL-USER-ebs72',
                pass: 'SENTINEL-PASS-ebs72',
            }),
        );

        expect(result.ok).toBe(false);
        const text = JSON.stringify(result);
        expect(text).toMatch(/"code":"[A-Z0-9_]+"/);
        for (const secret of ['127.0.0.1', 'SENTINEL', String(catcher.port)]) {
            expect(text).not.toContain(secret);
        }
    });

    it('gives a code for a failed login', async () => {
        const catcher = await startMailCatcher({ auth: { user: 'u', pass: 'right' } });
        try {
            const result = await verifySmtp(
                catcherConfig(catcher.port, { user: 'u', pass: 'wrong' }),
            );
            expect(result).toEqual({ ok: false, code: 'EAUTH' });
        } finally {
            await catcher.stop();
        }
    });
});
