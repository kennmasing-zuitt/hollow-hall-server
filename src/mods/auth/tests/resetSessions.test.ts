import { describe, expect, it } from 'vitest';
import { insertPasswordReset } from '../../../tests/fixtures/index.js';
import { bootstrappedClient } from '../../../tests/sessionClient.js';
import { AUTH_URLS } from '../rest/v1/paths.js';
import { csrfAgent, registerTestUser, signInAs, testUser } from './auth.helpers.js';
import { resetApp } from './passwordReset.helpers.js';
import { sessionCount, sessionDoc } from './sessionDocs.js';

const app = resetApp();
const NEW_PASSWORD = 'NewPass123!';

async function twoUsers() {
    const a = await registerTestUser();
    const b = await registerTestUser({ email: 'b@example.com' });
    const aClients = [await csrfAgent(app), await csrfAgent(app), await csrfAgent(app)];
    for (const client of aClients) await signInAs(client, a.user.id);
    const bClient = await csrfAgent(app);
    await signInAs(bClient, b.user.id);
    return { a, b, aClients, bClient };
}

describe('a password reset and the sessions', () => {
    it('ends every session of the user on every device and leaves other users alone', async () => {
        const { a, aClients, bClient } = await twoUsers();
        const { token } = await insertPasswordReset(a.user._id);
        const caller = await bootstrappedClient(app); // anonymous: nobody is signed in on it

        await caller
            .post(AUTH_URLS.resetPassword)
            .send({ token, password: NEW_PASSWORD })
            .expect(200);

        for (const client of aClients) expect((await client.get(AUTH_URLS.me)).status).toBe(401);
        expect((await bClient.get(AUTH_URLS.me)).status).toBe(200);
        expect(await sessionCount()).toBe(2); // B's and the caller's anonymous one
    });

    it('ends the session of the signed-in caller too, and does not write it back', async () => {
        const { a, aClients } = await twoUsers();
        const { token } = await insertPasswordReset(a.user._id);
        const caller = aClients[0]!;
        const sid = caller.sid;

        const res = await caller
            .post(AUTH_URLS.resetPassword)
            .send({ token, password: NEW_PASSWORD });

        expect(res.status).toBe(200);
        expect(await sessionDoc(sid)).toBeNull();
        expect(caller.cookie).toBeUndefined(); // the response cleared the cookie
        expect((await caller.get(AUTH_URLS.me)).status).toBe(401);
        expect(await sessionDoc(sid)).toBeNull();
    });

    it('keeps the session of a different signed-in user who sends the reset', async () => {
        const { a, bClient } = await twoUsers();
        const { token } = await insertPasswordReset(a.user._id);

        await bClient
            .post(AUTH_URLS.resetPassword)
            .send({ token, password: NEW_PASSWORD })
            .expect(200);

        expect((await bClient.get(AUTH_URLS.me)).status).toBe(200);
    });

    it('does not sign anyone in; signing in with the new password starts a new session', async () => {
        const { a } = await registerTestUser().then((a) => ({ a }));
        const { token } = await insertPasswordReset(a.user._id);
        const client = await bootstrappedClient(app);

        await client
            .post(AUTH_URLS.resetPassword)
            .send({ token, password: NEW_PASSWORD })
            .expect(200);
        expect((await client.get(AUTH_URLS.me)).status).toBe(401);

        await client.csrf();
        await client
            .post(AUTH_URLS.signIn)
            .send({ email: testUser.email, password: NEW_PASSWORD })
            .expect(200);
        expect((await client.get(AUTH_URLS.me)).status).toBe(200);
    });

    it('keeps every session when the link is refused', async () => {
        const { a, aClients } = await twoUsers();
        const { token } = await insertPasswordReset(a.user._id, { usedAt: new Date() });

        const res = await (
            await bootstrappedClient(app)
        )
            .post(AUTH_URLS.resetPassword)
            .send({ token, password: NEW_PASSWORD });

        expect(res.status).toBe(410);
        for (const client of aClients) expect((await client.get(AUTH_URLS.me)).status).toBe(200);
    });
});
