import { describe, expect, it } from 'vitest';
import { createApp } from '../../../core/loaders/app.js';
import type { AppModule } from '../../../shared/shared.types.js';
import { AUTH_BASE, AUTH_URLS } from '../rest/v1/paths.js';
import { createAuthRouter } from '../rest/v1/auth.routes.js';
import { csrfAgent, registerTestUser, testUser } from './auth.helpers.js';

const appWith = (signInLimit: number) => {
    const auth: AppModule = {
        name: 'auth',
        basePath: AUTH_BASE,
        routers: { v1: createAuthRouter({ signInLimit }) },
    };
    return createApp({ mods: [auth] });
};

describe(`POST ${AUTH_URLS.signIn} rate limit`, () => {
    it('is 429 after the failed tries, even with the right password, with a { message } body', async () => {
        await registerTestUser();
        const client = await csrfAgent(appWith(3));
        const bad = () =>
            client.post(AUTH_URLS.signIn).send({ email: testUser.email, password: 'WrongPass1!' });

        const statuses = [(await bad()).status, (await bad()).status, (await bad()).status];
        const blocked = await client
            .post(AUTH_URLS.signIn)
            .send({ email: testUser.email, password: testUser.password });

        expect(statuses).toEqual([401, 401, 401]);
        expect(blocked.status).toBe(429);
        expect(blocked.body).toEqual({ message: 'Too many requests. Try again later.' });
    });

    it('does not count successful sign-ins', async () => {
        await registerTestUser();
        const client = await csrfAgent(appWith(3));
        const good = { email: testUser.email, password: testUser.password };

        for (let i = 0; i < 5; i++) {
            await client.post(AUTH_URLS.signIn).send(good).expect(200);
            await client.csrf();
        }
        const res = await client.post(AUTH_URLS.signIn).send(good);

        expect(res.status).toBe(200);
    });

    it('does not count failed sign-ups against sign-in', async () => {
        await registerTestUser();
        const client = await csrfAgent(appWith(2));
        for (let i = 0; i < 3; i++) {
            await client.post(AUTH_URLS.register).send({ email: 'bad' }).expect(422);
        }

        await client
            .post(AUTH_URLS.signIn)
            .send({ email: testUser.email, password: testUser.password })
            .expect(200);
    });
});
