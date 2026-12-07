// EBS-69, acceptance 1: the password-reset journey through HTTP and a real SMTP catcher (no real
// address). Per-rule unit tests live in src/mods/auth/tests (forgotPassword, forgotPasswordRateLimit,
// resetPassword, resetPasswordConcurrency, resetSessions); this file runs the whole path in order and
// checks what only the whole path shows: the mail's link redeems once, within 30 minutes, ends every
// session, and cancels the older links.
import bcrypt from 'bcryptjs';
import { afterEach, describe, expect, it } from 'vitest';
import { useFakeClock, type FakeClock } from '../fixtures/index.js';
import { bootstrappedClient, type SessionClient } from '../sessionClient.js';
import {
    registerTestUser,
    signInWithPassword,
    testUser,
} from '../../mods/auth/tests/auth.helpers.js';
import {
    resetApp,
    resetCollection,
    settled,
    tokenFromMail,
    useMailCatcher,
} from '../../mods/auth/tests/passwordReset.helpers.js';
import { UserModel } from '../../mods/users/db/user.model.js';
import { createSmtpTransport, setMailTransport } from '../../mods/email/index.js';
import { catcherConfig } from '../../mods/email/tests/fixtures.js';
import { startMailCatcher } from '../../mods/email/tests/mailCatcher.js';
import { sessionCount } from '../../mods/auth/tests/sessionDocs.js';
import { AUTH_URLS } from '../../mods/auth/rest/v1/paths.js';

const MESSAGE = { message: "We've sent a reset link." };
const GONE = { message: 'This reset link has expired or was already used.' };
const NEW_PASSWORD = 'A-Brand-New-Pass-1';

let clock: FakeClock | undefined;
afterEach(() => {
    clock?.restore();
    clock = undefined;
});

const forgot = (client: SessionClient, email: string) =>
    client.post(AUTH_URLS.forgotPassword).send({ email });
const reset = (client: SessionClient, token: string, password = NEW_PASSWORD) =>
    client.post(AUTH_URLS.resetPassword).send({ token, password });
const hashOf = async (): Promise<string> =>
    (await UserModel.findOne({ email: testUser.email }).select('+passwordHash').lean())!
        .passwordHash;

describe('forgot-password: the same answer for every email', () => {
    it('answers a known and an unknown email alike, and mails only the known one', async () => {
        const catcher = await useMailCatcher();
        await registerTestUser();
        const client = await bootstrappedClient(resetApp());

        const known = await forgot(client, testUser.email);
        const unknown = await forgot(client, 'nobody@example.com');
        await settled();

        expect([known.status, unknown.status]).toEqual([200, 200]);
        expect(known.body).toEqual(MESSAGE);
        expect(unknown.body).toEqual(MESSAGE);
        expect(Object.keys(known.headers).sort()).toEqual(Object.keys(unknown.headers).sort());
        expect(catcher.messages.flatMap((m) => m.to)).toEqual([testUser.email]);
        expect(catcher.messages[0]?.from).toBe('no-reply@mail.hollowhall.masings.com');
    });

    it('does not wait for the mail: both answers come back while the SMTP server is still thinking', async () => {
        const slow = await startMailCatcher({ acceptDelayMs: 400 });
        setMailTransport(createSmtpTransport(catcherConfig(slow.port)));
        try {
            await registerTestUser();
            const client = await bootstrappedClient(resetApp());

            const timed = async (email: string): Promise<number> => {
                const started = performance.now();
                await forgot(client, email).expect(200);
                return performance.now() - started;
            };
            const knownMs = await timed(testUser.email);
            const unknownMs = await timed('nobody@example.com');

            // Not a timing guarantee: no account-dependent await, so neither answer waited for the 400 ms
            expect(knownMs).toBeLessThan(350);
            expect(unknownMs).toBeLessThan(350);
            expect(Math.abs(knownMs - unknownMs)).toBeLessThan(300);
            await settled();
            expect(slow.messages).toHaveLength(1);
        } finally {
            setMailTransport(null);
            await slow.stop();
        }
    });
});

describe('forgot-password limits', () => {
    it('is 429 on the 4th request for one email in an hour, with the same body for known and unknown emails', async () => {
        await useMailCatcher();
        await registerTestUser();
        const client = await bootstrappedClient(
            resetApp({ forgotEmailLimit: 3, forgotIpLimit: 1000 }),
        );

        for (const email of [testUser.email, 'nobody@example.com']) {
            const statuses: number[] = [];
            let last: { body: unknown } = { body: null };
            for (let i = 0; i < 4; i += 1) {
                const res = await forgot(client, email);
                statuses.push(res.status);
                last = res;
            }
            expect(statuses, email).toEqual([200, 200, 200, 429]);
            expect(last.body).toEqual({ message: 'Too many requests. Try again later.' });
        }
        await settled();
    });

    it('is 429 on the 11th request from one IP in an hour, whatever the emails', async () => {
        await useMailCatcher();
        const client = await bootstrappedClient(
            resetApp({ forgotEmailLimit: 1000, forgotIpLimit: 10 }),
        );
        const statuses: number[] = [];
        for (let i = 0; i < 11; i += 1) {
            statuses.push((await forgot(client, `person-${i}@example.com`)).status);
        }
        expect(statuses).toEqual([...Array<number>(10).fill(200), 429]);
    });
});

describe('the link in the mail', () => {
    async function mailedLink(): Promise<{ client: SessionClient; token: string; userId: string }> {
        const catcher = await useMailCatcher();
        const { user } = await registerTestUser();
        const client = await bootstrappedClient(resetApp());
        await forgot(client, testUser.email).expect(200);
        await settled();
        const text = catcher.messages.at(-1)?.text ?? '';
        expect(text).toMatch(/\/reset-password#token=/);
        expect(text).toMatch(/30 minutes/);
        return { client, token: tokenFromMail(text), userId: user.id };
    }

    it('works after 29 minutes and sets the new password', async () => {
        clock = useFakeClock('2026-12-06T10:00');
        const { client, token } = await mailedLink();
        clock.advance(29);

        const res = await reset(client, token);

        expect(res.status).toBe(200);
        expect(await bcrypt.compare(NEW_PASSWORD, await hashOf())).toBe(true);
    });

    it('is 410 after 31 minutes, and the password stays as it was', async () => {
        clock = useFakeClock('2026-12-06T10:00');
        const { client, token } = await mailedLink();
        clock.advance(31);

        const res = await reset(client, token);

        expect(res.status).toBe(410);
        expect(res.body).toEqual(GONE);
        expect(await bcrypt.compare(testUser.password, await hashOf())).toBe(true);
    });

    it('is 410 on a second use, and the second password is not set', async () => {
        const { client, token } = await mailedLink();
        await reset(client, token).expect(200);

        const again = await reset(client, token, 'Second-Try-Pass-2');

        expect(again.status).toBe(410);
        expect(await bcrypt.compare(NEW_PASSWORD, await hashOf())).toBe(true);
    });

    it('lets exactly one of five simultaneous redemptions win (the other four get 410)', async () => {
        const { token } = await mailedLink();
        const rapp = resetApp();
        const passwords = [1, 2, 3, 4, 5].map((n) => `Racing-Password-${n}`);
        const clients = await Promise.all(passwords.map(() => bootstrappedClient(rapp)));

        const responses = await Promise.all(
            clients.map((c, i) => reset(c, token, passwords[i] as string)),
        );

        expect(responses.map((r) => r.status).sort()).toEqual([200, 410, 410, 410, 410]);
        const winner = passwords[responses.findIndex((r) => r.status === 200)] as string;
        expect(await bcrypt.compare(winner, await hashOf())).toBe(true);
        expect(await resetCollection().countDocuments({ usedAt: { $ne: null } })).toBe(1);
    });

    it('cancels the older open links: asking twice, redeeming the newer one, the older gives 410', async () => {
        const catcher = await useMailCatcher();
        await registerTestUser();
        const client = await bootstrappedClient(resetApp());
        await forgot(client, testUser.email).expect(200);
        await forgot(client, testUser.email).expect(200);
        await settled();
        const [older, newer] = catcher.messages.map((m) => tokenFromMail(m.text));
        expect(older).not.toBe(newer);

        await reset(client, newer as string).expect(200);
        const res = await reset(client, older as string, 'Older-Link-Pass-3');

        expect(res.status).toBe(410);
        expect(await bcrypt.compare(NEW_PASSWORD, await hashOf())).toBe(true);
        expect(await resetCollection().countDocuments({ usedAt: null })).toBe(0);
    });

    it('ends the sessions of every browser of the user and none of another user', async () => {
        const { client, token, userId } = await mailedLink();
        const rapp = resetApp();
        const browsers = await Promise.all([bootstrappedClient(rapp), bootstrappedClient(rapp)]);
        for (const b of browsers) await signInWithPassword(b, testUser.email, testUser.password);
        const other = await registerTestUser({ email: 'other@example.com' });
        const otherBrowser = await bootstrappedClient(rapp);
        await signInWithPassword(otherBrowser, other.user.email, other.body.password);
        expect(userId).toBeTruthy();
        const before = await sessionCount();

        await reset(client, token).expect(200);

        for (const b of browsers) await b.get(AUTH_URLS.me).expect(401);
        await otherBrowser.get(AUTH_URLS.me).expect(200);
        expect(await sessionCount()).toBeLessThan(before);
        // The new password signs in; the old one does not
        const fresh = await bootstrappedClient(rapp);
        await fresh
            .post(AUTH_URLS.signIn)
            .send({ email: testUser.email, password: testUser.password })
            .expect(401);
        await fresh
            .post(AUTH_URLS.signIn)
            .send({ email: testUser.email, password: NEW_PASSWORD })
            .expect(200);
    });

    it('is 400 for a malformed token and 422 for a weak password, and the link stays usable', async () => {
        const { client, token } = await mailedLink();

        const malformed = await reset(client, 'not-a-token');
        const weak = await reset(client, token, 'short');

        expect(malformed.status).toBe(400);
        expect(malformed.body).toEqual({ message: 'This reset link is not valid.' });
        expect(weak.status).toBe(422);
        expect(weak.body).toHaveProperty('errors');
        await reset(client, token).expect(200);
    });
});
