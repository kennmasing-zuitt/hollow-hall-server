import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { env } from '../../../core/config/env.js';
import { captureLogs, type LogCapture } from '../../../tests/logCapture.js';
import { bootstrappedClient } from '../../../tests/sessionClient.js';
import type { MailMessage } from '../../email/index.js';
import { AUTH_URLS } from '../rest/v1/paths.js';
import { registerTestUser, testUser } from './auth.helpers.js';
import {
    resetApp,
    resetCollection,
    settled,
    storedResets,
    tokenFromMail,
    useMailCatcher,
    useSilentTransport,
    useTransport,
} from './passwordReset.helpers.js';

const app = resetApp();
const KNOWN = testUser.email;
const UNKNOWN = 'nobody-73@example.com';
const MESSAGE = { message: "We've sent a reset link." };

const forgot = async (email: string) => {
    const client = await bootstrappedClient(app);
    return client.post(AUTH_URLS.forgotPassword).send({ email });
};

describe(`POST ${AUTH_URLS.forgotPassword}`, () => {
    it('answers a known and an unknown email with the same status, body and header names', async () => {
        useSilentTransport();
        await registerTestUser();

        const known = await forgot(KNOWN);
        const unknown = await forgot(UNKNOWN);
        await settled();

        expect(known.status).toBe(200);
        expect(unknown.status).toBe(200);
        expect(known.body).toEqual(MESSAGE);
        expect(unknown.body).toEqual(MESSAGE);
        expect(Object.keys(known.headers).sort()).toEqual(Object.keys(unknown.headers).sort());
        expect(known.headers['cache-control']).toBe('no-store');
        expect(known.headers['content-length']).toBe(unknown.headers['content-length']);
    });

    it('mails one link to a known email and stores only its SHA-256', async () => {
        const catcher = await useMailCatcher();
        await registerTestUser();

        await forgot(`  ${KNOWN.toUpperCase()} `).then((res) => expect(res.status).toBe(200));
        await settled();

        expect(catcher.messages).toHaveLength(1);
        const mail = catcher.messages[0]!;
        expect(mail.to).toEqual([KNOWN]);
        expect(mail.subject).toBe('Reset your Hollow Hall password');
        expect(mail.text).toContain(`${env.CLIENT_URL}/reset-password#token=`);
        const token = tokenFromMail(mail.text);
        expect(token).toHaveLength(43);
        expect(Buffer.from(token, 'base64url')).toHaveLength(32);

        const docs = await storedResets();
        expect(docs).toHaveLength(1);
        expect(docs[0]!.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
        expect(docs[0]!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
        expect(docs[0]!.usedAt).toBeNull();
        expect(JSON.stringify(docs)).not.toContain(token);
    });

    it('makes a new token for each request', async () => {
        const catcher = await useMailCatcher();
        await registerTestUser();

        await forgot(KNOWN);
        await forgot(KNOWN);
        await settled();

        const tokens = catcher.messages.map((m) => tokenFromMail(m.text));
        expect(new Set(tokens).size).toBe(2);
        expect(await storedResets()).toHaveLength(2);
    });

    it('sets expiresAt exactly 30 minutes after createdAt (real clock, one reading)', async () => {
        useSilentTransport();
        await registerTestUser();
        const before = Date.now();

        await forgot(KNOWN);
        await settled();

        const [doc] = await storedResets();
        expect(doc!.expiresAt.getTime() - doc!.createdAt.getTime()).toBe(30 * 60_000);
        expect(doc!.createdAt.getTime()).toBeGreaterThanOrEqual(before);
        expect(doc!.createdAt.getTime()).toBeLessThanOrEqual(Date.now());
    });

    it('creates no document and sends nothing for an unknown email', async () => {
        const catcher = await useMailCatcher();
        await registerTestUser();

        const res = await forgot(UNKNOWN);
        await settled();

        expect(res.status).toBe(200);
        expect(catcher.messages).toHaveLength(0);
        expect(await resetCollection().countDocuments()).toBe(0);
    });

    it('answers while the mail is still being sent (the timing does not depend on the account)', async () => {
        await registerTestUser();
        let release: () => void = () => {};
        let started = false;
        const sent: MailMessage[] = [];
        useTransport({
            send: (message) =>
                new Promise((resolve) => {
                    started = true;
                    release = () => {
                        sent.push(message);
                        resolve({ messageId: 'slow' });
                    };
                }),
        });

        const res = await forgot(KNOWN); // would never return if the route waited for the mail
        expect(res.status).toBe(200);
        expect(sent).toHaveLength(0);

        await expect.poll(() => started).toBe(true); // the send is in flight, still unfinished
        release();
        await settled();
        expect(sent).toHaveLength(1);
    });

    describe('when the mail server refuses', () => {
        let logs: LogCapture;
        beforeEach(() => {
            logs = captureLogs();
        });
        afterEach(() => logs.restore());

        it('still answers 200 and logs the template and a code, nothing else', async () => {
            await registerTestUser();
            useTransport({
                send: async () => {
                    throw Object.assign(
                        new Error('550 SENTINEL_SMTP_TEXT_73 for test@example.com'),
                        {
                            responseCode: 550,
                        },
                    );
                },
            });

            const res = await forgot(KNOWN);
            await settled();

            expect(res.status).toBe(200);
            expect(res.body).toEqual(MESSAGE);
            const failure = logs.lines().filter((line) => line.includes('Email send failed'));
            expect(failure).toHaveLength(1);
            expect(failure[0]).toContain('"template":"passwordReset"');
            expect(failure[0]).toContain('"smtpCode":550');
            expect(logs.text()).not.toContain('SENTINEL_SMTP_TEXT_73');
            expect(logs.text()).not.toContain(KNOWN);
        });
    });

    it('is 422 for a bad or missing email, and makes nothing', async () => {
        useSilentTransport();
        const client = await bootstrappedClient(app);

        for (const body of [
            { email: 'bad' },
            {},
            { email: 5 },
            { email: `${'a'.repeat(250)}@x.io` },
        ]) {
            const res = await client.post(AUTH_URLS.forgotPassword).send(body);
            expect(res.status).toBe(422);
            expect(res.body).toMatchObject({ errors: { email: expect.any(String) } });
        }
        await settled();
        expect(await resetCollection().countDocuments()).toBe(0);
    });

    it('is 403 without a CSRF token and does nothing', async () => {
        const catcher = await useMailCatcher();
        await registerTestUser();
        const client = await bootstrappedClient(app);
        client.token = undefined;

        const res = await client.post(AUTH_URLS.forgotPassword).send({ email: KNOWN });
        await settled();

        expect(res.status).toBe(403);
        expect(res.body).toEqual({ message: 'Invalid CSRF token.' });
        expect(catcher.messages).toHaveLength(0);
        expect(await resetCollection().countDocuments()).toBe(0);
    });
});
