import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../../tests/logCapture.js';
import { AUTH_URLS } from '../rest/v1/paths.js';
import { csrfAgent, registerTestUser, signInAs } from './auth.helpers.js';

// Release gate for sessions: the CSRF token, the session id, the cookie and the password never
// reach the log, on success or on failure.
describe('session log output', () => {
    let logs: LogCapture;
    beforeEach(() => {
        logs = captureLogs();
    });
    afterEach(() => {
        logs.restore();
    });

    it('logs no token, session id, cookie value or password through csrf, sign-in, me and sign-out', async () => {
        const { user } = await registerTestUser({ email: 'sentinel-sess-ebs56@example.com' });
        const client = await csrfAgent();
        await signInAs(client, user.id);
        const secrets = [
            client.token!,
            client.sid!,
            client.cookie!.split('=')[1]!,
            'SENTINEL_SESS_PW',
        ];

        await client.get(AUTH_URLS.me).expect(200);
        await client
            .post(AUTH_URLS.register)
            .send({ firstName: 'S', lastName: 'T', email: 'bad', password: 'SENTINEL_SESS_PW' })
            .expect(422);
        await client.post(AUTH_URLS.signOut).expect(200);

        expect(logs.text()).toContain('Request finished');
        expectNoSentinels(logs.text(), [...secrets, 'sentinel-sess-ebs56@example.com']);
    });

    it('logs no token or cookie when the CSRF check fails, or when the cookie is forged', async () => {
        const client = await csrfAgent();
        const secrets = [
            client.token!,
            client.sid!,
            'SENTINEL_FORGED_TOKEN',
            'SENTINEL_FORGED_SID',
        ];

        await client
            .post(AUTH_URLS.signOut)
            .set('X-CSRF-Token', 'SENTINEL_FORGED_TOKEN')
            .expect(403);
        await client
            .get(AUTH_URLS.me)
            .set('Cookie', 'hh.sid=s%3ASENTINEL_FORGED_SID.bad')
            .expect(401);

        expect(logs.text()).toContain('Request finished');
        expectNoSentinels(logs.text(), secrets);
    });
});
