import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../../tests/logCapture.js';
import { AUTH_URLS } from '../rest/v1/paths.js';
import { csrfAgent, registerTestUser } from './auth.helpers.js';

const email = 'sentinel-signin-ebs51@example.com';
const password = 'SENTINEL_SIGNIN_PW_51';

// Release gate for sign-in: the password, the email, the CSRF token, the session id and the
// cookie never reach the log, on success or on failure.
describe('sign-in log output', () => {
    let logs: LogCapture;
    beforeEach(() => {
        logs = captureLogs();
    });
    afterEach(() => {
        logs.restore();
    });

    it('logs no secret or personal field on 200, 401, 422 and 403', async () => {
        await registerTestUser({ email, password });
        const client = await csrfAgent();
        const oldToken = client.token!;
        const oldSid = client.sid!;
        const forged = 'SENTINEL_SIGNIN_FORGED_TOKEN';

        await client
            .post(AUTH_URLS.signIn)
            .send({ email, password: 'SENTINEL_WRONG_PW_51' })
            .expect(401);
        await client
            .post(AUTH_URLS.signIn)
            .send({ email: `x${email}`, password: 'SENTINEL_WRONG_PW_51' })
            .expect(401);
        await client
            .post(AUTH_URLS.signIn)
            .send({ email: `${email}@bad`, password })
            .expect(422);
        await client
            .post(AUTH_URLS.signIn)
            .set('X-CSRF-Token', forged)
            .send({ email, password })
            .expect(403);
        await client.post(AUTH_URLS.signIn).send({ email, password }).expect(200);
        const newToken = await client.csrf();
        const secrets = [
            newToken,
            password,
            'SENTINEL_WRONG_PW_51',
            email,
            oldToken,
            oldSid,
            forged,
            client.sid!,
            client.cookie!.split('=')[1]!,
        ];
        await client.get(AUTH_URLS.me).expect(200);

        expect(logs.text()).toContain('Request finished');
        expectNoSentinels(logs.text(), secrets);
    });
});
