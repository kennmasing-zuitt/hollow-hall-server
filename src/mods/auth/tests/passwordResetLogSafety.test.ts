import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../../tests/logCapture.js';
import { insertPasswordReset } from '../../../tests/fixtures/index.js';
import { bootstrappedClient } from '../../../tests/sessionClient.js';
import { AUTH_URLS } from '../rest/v1/paths.js';
import { registerTestUser } from './auth.helpers.js';
import {
    resetApp,
    settled,
    storedResets,
    tokenFromMail,
    useMailCatcher,
    useTransport,
} from './passwordReset.helpers.js';

const app = resetApp();
const email = 'sentinel-reset-ebs73@example.com';
const firstName = 'SentinelFirstEbs73';
const oldPassword = 'SENTINEL_OLD_PW_73';
const newPassword = 'SENTINEL_NEW_PW_73';
const badPassword = 'SNT_73'; // 6 bytes: too short
const smtpText = 'SENTINEL_SMTP_TEXT_73';
const forged = 'SENTINEL_FORGED_TOKEN_73';

// Release gate for password reset: the raw token, its hash, the passwords, the email address and
// the first name never reach the log, on any path.
describe('password reset log output', () => {
    let logs: LogCapture;
    beforeEach(() => {
        logs = captureLogs();
    });
    afterEach(() => {
        logs.restore();
    });

    it('logs no token, hash, password or personal field on forgot (200, failed mail, 422) and reset (200, 410, 422, 400)', async () => {
        const catcher = await useMailCatcher();
        await registerTestUser({ email, firstName, password: oldPassword });
        const client = await bootstrappedClient(app);
        const post = (url: string, body: object) => client.post(url).send(body);

        // forgot: the mail goes out and carries the token
        await post(AUTH_URLS.forgotPassword, { email }).expect(200);
        await settled();
        const token = tokenFromMail(catcher.messages[0]!.text);

        // forgot: the mail server refuses (its text must not reach the log)
        useTransport({
            send: async () => {
                throw Object.assign(new Error(`550 ${smtpText} ${email}`), { responseCode: 550 });
            },
        });
        await post(AUTH_URLS.forgotPassword, { email }).expect(200);
        await post(AUTH_URLS.forgotPassword, { email: `${email}@bad` }).expect(422);
        await post(AUTH_URLS.forgotPassword, { email: `x${email}` }).expect(200); // unknown
        await settled();

        // reset: 422, 400, 200, then 410 for the used link
        await post(AUTH_URLS.resetPassword, { token, password: badPassword }).expect(422);
        await post(AUTH_URLS.resetPassword, { token: forged, password: newPassword }).expect(400);
        await post(AUTH_URLS.resetPassword, { token, password: newPassword }).expect(200);
        await post(AUTH_URLS.resetPassword, { token, password: newPassword }).expect(410);
        const planted = await insertPasswordReset((await storedResets())[0]!.userId, {
            expiresAt: new Date(Date.now() - 1000),
        });
        await post(AUTH_URLS.resetPassword, { token: planted.token, password: newPassword }).expect(
            410,
        );

        const hashes = [...(await storedResets()).map((d) => d.tokenHash), planted.tokenHash];
        expect(logs.text()).toContain('Request finished');
        expect(logs.text()).toContain('Email send failed');
        expectNoSentinels(logs.text(), [
            token,
            planted.token,
            ...hashes,
            newPassword,
            oldPassword,
            badPassword,
            smtpText,
            forged,
            email,
            firstName,
            client.sid ?? 'no-sid',
        ]);
    });
});
