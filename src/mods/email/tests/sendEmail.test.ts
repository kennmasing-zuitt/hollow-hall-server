import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../../core/config/env.js';
import {
    createSmtpTransport,
    sendEmail,
    setMailTransport,
    smtpConfigFromEnv,
    type MailTransport,
} from '../index.js';
import { startMailCatcher, type MailCatcher } from './mailCatcher.js';
import { bookingEmail, catcherConfig, enquiryEmail, resetEmail } from './fixtures.js';

let catcher: MailCatcher | null = null;

async function useCatcher(options?: Parameters<typeof startMailCatcher>[0], user = '', pass = '') {
    catcher = await startMailCatcher(options);
    setMailTransport(createSmtpTransport(catcherConfig(catcher.port, { user, pass })));
    return catcher;
}

beforeEach(() => {
    catcher = null;
});

afterEach(async () => {
    setMailTransport(null);
    await catcher?.stop();
});

describe('sendEmail: success', () => {
    it('sends one message and says sent after the server accepted it', async () => {
        const c = await useCatcher();

        const result = await sendEmail(resetEmail('mara@example.com'));

        expect(result.status).toBe('sent');
        expect(result.status === 'sent' && result.messageId).toBeTruthy();
        expect(c.messages).toHaveLength(1);
        expect(c.messages[0]).toMatchObject({
            to: ['mara@example.com'],
            from: env.EMAIL_FROM,
            subject: 'Reset your Hollow Hall password',
        });
        expect(c.messages[0]?.text).toContain('https://hh.test/reset-password#token=abc');
    });

    it('uses the placeholder sender by default', () => {
        expect(env.EMAIL_FROM).toBe('no-reply@mail.hollowhall.masings.com');
    });

    it.each([
        ['enquiryReply', enquiryEmail(), 'Re: Parking at the hall (HHE-2612060001)'],
        [
            'bookingConfirmation',
            bookingEmail(),
            'Booking confirmed: Lantern Night (HHB-2612060001)',
        ],
    ])('sends the %s template', async (_name, email, subject) => {
        const c = await useCatcher();

        expect((await sendEmail(email)).status).toBe('sent');

        expect(c.messages[0]?.subject).toBe(subject);
    });

    it('signs in when a user is set', async () => {
        const c = await useCatcher({ auth: { user: 'u', pass: 'p' } }, 'u', 'p');

        expect((await sendEmail(resetEmail())).status).toBe('sent');
        expect(c.messages).toHaveLength(1);
    });

    it('reads its SMTP settings from the environment', () => {
        expect(smtpConfigFromEnv()).toEqual({
            host: env.SMTP_HOST,
            port: env.SMTP_PORT,
            secure: env.SMTP_SECURE,
            user: env.SMTP_USER,
            pass: env.SMTP_PASS,
            timeoutMs: env.SMTP_TIMEOUT_MS,
        });
    });
});

describe('sendEmail: failure', () => {
    it('reports a refused recipient as rejected, without throwing', async () => {
        const c = await useCatcher({ rejectRecipientWith: 'no such user' });

        await expect(sendEmail(resetEmail())).resolves.toEqual({
            status: 'failed',
            reason: 'rejected',
        });
        expect(c.messages).toHaveLength(0);
    });

    it('reports a refused message (after DATA) as rejected', async () => {
        const c = await useCatcher({ rejectDataWith: 'message refused' });

        await expect(sendEmail(resetEmail())).resolves.toEqual({
            status: 'failed',
            reason: 'rejected',
        });
        expect(c.messages).toHaveLength(0);
    });

    it('reports a stopped server as unavailable', async () => {
        const c = await useCatcher();
        await c.stop();

        await expect(sendEmail(resetEmail())).resolves.toEqual({
            status: 'failed',
            reason: 'unavailable',
        });
    });

    it('reports a failed login as unavailable, not rejected', async () => {
        await useCatcher({ auth: { user: 'u', pass: 'right' } }, 'u', 'wrong');

        await expect(sendEmail(resetEmail())).resolves.toEqual({
            status: 'failed',
            reason: 'unavailable',
        });
    });

    it('does not fall back to a second transport', async () => {
        const second: MailTransport = { send: vi.fn(() => Promise.resolve({ messageId: 'x' })) };
        const first: MailTransport = { send: vi.fn(() => Promise.reject(new Error('down'))) };
        setMailTransport(first);

        const result = await sendEmail(resetEmail());

        expect(result).toEqual({ status: 'failed', reason: 'unavailable' });
        expect(first.send).toHaveBeenCalledTimes(1);
        expect(second.send).not.toHaveBeenCalled();
    });

    it('refuses an unknown template and sends nothing', async () => {
        const c = await useCatcher();
        const bad = { template: 'newsletter', to: 'a@example.com', data: {} };

        await expect(sendEmail(bad as never)).rejects.toThrow('Unknown email template');
        expect(c.messages).toHaveLength(0);
    });
});
