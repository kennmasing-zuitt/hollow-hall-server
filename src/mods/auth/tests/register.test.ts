import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { usersService } from '../../users/service/index.js';
import { UserModel } from '../../users/db/user.model.js';
import { csrfAgent, registerTestUser, testUser } from './auth.helpers.js';
import { AUTH_URLS } from '../rest/v1/paths.js';
import { authService } from '../service/index.js';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../../tests/logCapture.js';

describe(`POST ${AUTH_URLS.register}`, () => {
    it('creates a user without returning the password', async () => {
        const res = await (await csrfAgent()).post(AUTH_URLS.register).send(testUser);

        expect(res.status).toBe(201);
        expect(res.body).toEqual({ message: 'Registered! You can now log in.' });

        const user = await usersService.findByEmail(testUser.email);
        expect(user).toBeTruthy();
        expect(user!.password).not.toBe(testUser.password);
    });

    it('rejects a duplicate email with 409 and errors.email', async () => {
        await registerTestUser(); // seed via service
        const res = await (await csrfAgent()).post(AUTH_URLS.register).send(testUser); // hit the route

        expect(res.status).toBe(409);
        expect(res.body).toEqual({
            message: 'An account with this email already exists.',
            errors: { email: 'An account with this email already exists.' },
        });
    });

    it('rejects an invalid email with 422 and errors.email', async () => {
        const res = await (
            await csrfAgent()
        )
            .post(AUTH_URLS.register)
            .send({ ...testUser, email: 'not-an-email' });

        expect(res.status).toBe(422);
        expect(res.body.message).toBe('Check the highlighted fields.');
        expect(res.body.errors).toHaveProperty('email');
    });

    it('rejects a short password with 422 and errors.password', async () => {
        const res = await (
            await csrfAgent()
        )
            .post(AUTH_URLS.register)
            .send({ ...testUser, password: 'short' });

        expect(res.status).toBe(422);
        expect(res.body.errors).toHaveProperty('password');
    });

    it('lets one of two simultaneous sign-ups with the same email win', async () => {
        await UserModel.init(); // the unique index must exist for the race to be decided by it

        const client = await csrfAgent();
        const results = await Promise.all([
            client.post(AUTH_URLS.register).send(testUser),
            client.post(AUTH_URLS.register).send(testUser),
        ]);

        expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
        const loser = results.find((r) => r.status === 409)!;
        expect(loser.body.errors).toHaveProperty('email');
        expect(await UserModel.countDocuments({ email: testUser.email })).toBe(1);
    });
});

describe('authService.register', () => {
    it('turns a duplicate-key error from the unique index into the 409 email error', async () => {
        await UserModel.init();
        await registerTestUser();
        // Pretend the pre-check missed the user (the race): only the index can reject it now.
        vi.spyOn(usersService, 'findByEmail').mockResolvedValueOnce(null);

        await expect(
            authService.register(testUser.name, testUser.email, testUser.password),
        ).rejects.toMatchObject({ status: 409, errors: { email: expect.any(String) } });
    });
});

// Release gate for identity: a sign-up (success or failure) must leave no password or email in the log.
describe('register log output', () => {
    const sentinels = [
        'SENTINEL_REG_PW_ebs54',
        'sentinel-reg-ebs54@example.com',
        'SENTINEL_REG_NAME',
    ];
    let logs: LogCapture;
    beforeEach(() => {
        logs = captureLogs();
    });
    afterEach(() => {
        logs.restore();
    });

    it('logs no password or email on success (201) or on a duplicate (409)', async () => {
        const body = { name: 'SENTINEL_REG_NAME', email: sentinels[1], password: sentinels[0] };

        const first = await (await csrfAgent()).post(AUTH_URLS.register).send(body);
        const second = await (await csrfAgent()).post(AUTH_URLS.register).send(body);

        expect([first.status, second.status]).toEqual([201, 409]);
        expect(logs.text()).toContain('Request finished');
        expectNoSentinels(logs.text(), sentinels);
    });

    it('logs no password or email on a failed validation (422)', async () => {
        const res = await (await csrfAgent()).post(AUTH_URLS.register).send({
            name: 'SENTINEL_REG_NAME',
            email: 'sentinel-reg-ebs54@bad',
            password: sentinels[0],
        });

        expect(res.status).toBe(422);
        expect(logs.text()).toContain('Request finished');
        expectNoSentinels(logs.text(), sentinels);
    });

    it('logs no password or email when sign-up fails with an unexpected error', async () => {
        vi.spyOn(usersService, 'findByEmail').mockRejectedValueOnce(
            new Error(`db down for ${sentinels[1]} ${sentinels[0]}`),
        );

        const res = await (
            await csrfAgent()
        )
            .post(AUTH_URLS.register)
            .send({ name: 'SENTINEL_REG_NAME', email: sentinels[1], password: sentinels[0] });

        expect(res.status).toBe(500);
        expect(logs.text()).toContain('Unhandled Error');
        expectNoSentinels(logs.text(), sentinels);
    });
});
