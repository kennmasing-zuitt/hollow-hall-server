import { describe, expect, it } from 'vitest';
import { bootstrappedClient } from '../../../tests/sessionClient.js';
import { AUTH_URLS } from '../rest/v1/paths.js';
import { registerTestUser, testUser } from './auth.helpers.js';
import { resetApp, settled, useSilentTransport } from './passwordReset.helpers.js';

const TOO_MANY = { message: 'Too many requests. Try again later.' };

describe(`POST ${AUTH_URLS.forgotPassword} rate limit`, () => {
    it('is 429 on the 4th request for one email in an hour, known or unknown, with the same body', async () => {
        useSilentTransport();
        await registerTestUser();
        const client = await bootstrappedClient(resetApp({ forgotEmailLimit: 3 }));
        const ask = (email: string) => client.post(AUTH_URLS.forgotPassword).send({ email });

        for (const email of [testUser.email, 'nobody-73@example.com']) {
            const statuses: number[] = [];
            for (let i = 0; i < 3; i++) statuses.push((await ask(email)).status);
            const blocked = await ask(email);

            expect(statuses).toEqual([200, 200, 200]);
            expect(blocked.status).toBe(429);
            expect(blocked.body).toEqual(TOO_MANY);
        }
        await settled();
    });

    it('counts one address however it is written, and leaves other emails alone', async () => {
        useSilentTransport();
        const client = await bootstrappedClient(resetApp({ forgotEmailLimit: 3 }));
        const ask = (email: string) => client.post(AUTH_URLS.forgotPassword).send({ email });

        await ask('Same@Example.com');
        await ask(' same@example.com ');
        await ask('SAME@example.com');

        expect((await ask('same@example.com')).status).toBe(429);
        expect((await ask('other@example.com')).status).toBe(200);
        await settled();
    });

    it('is 429 on the 11th request from one IP, whatever the emails', async () => {
        useSilentTransport();
        const client = await bootstrappedClient(resetApp({ forgotIpLimit: 10 }));
        const statuses: number[] = [];

        for (let i = 0; i < 11; i++) {
            const res = await client
                .post(AUTH_URLS.forgotPassword)
                .send({ email: `person-${i}@example.com` });
            statuses.push(res.status);
        }

        expect(statuses).toEqual([...Array<number>(10).fill(200), 429]);
        await settled();
    });

    it('has its own counter: password reset requests do not use up sign-in tries', async () => {
        useSilentTransport();
        await registerTestUser();
        const client = await bootstrappedClient(resetApp({ forgotEmailLimit: 1, signInLimit: 2 }));
        await client.post(AUTH_URLS.forgotPassword).send({ email: testUser.email });
        await client.post(AUTH_URLS.forgotPassword).send({ email: testUser.email });

        await client
            .post(AUTH_URLS.signIn)
            .send({ email: testUser.email, password: testUser.password })
            .expect(200);
        await settled();
    });
});
