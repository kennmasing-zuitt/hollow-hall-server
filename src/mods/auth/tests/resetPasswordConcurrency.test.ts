import bcrypt from 'bcryptjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { insertPasswordReset } from '../../../tests/fixtures/index.js';
import { bootstrappedClient } from '../../../tests/sessionClient.js';
import { usersService } from '../../users/service/index.js';
import { UserModel } from '../../users/db/user.model.js';
import { authRepository } from '../db/repository/index.js';
import { AUTH_URLS } from '../rest/v1/paths.js';
import { csrfAgent, registerTestUser, signInAs, testUser } from './auth.helpers.js';
import { resetApp, resetCollection } from './passwordReset.helpers.js';
import { sessionCount } from './sessionDocs.js';

const app = resetApp();

afterEach(() => {
    vi.restoreAllMocks();
});

const hashOf = async (): Promise<string> =>
    (await UserModel.findOne({ email: testUser.email }).select('+passwordHash').lean())!
        .passwordHash;

describe('redeeming one link many times at once', () => {
    it('lets exactly one request win, 410 for the rest', async () => {
        const { user } = await registerTestUser();
        const { token, tokenHash } = await insertPasswordReset(user._id);
        const passwords = [1, 2, 3, 4, 5].map((n) => `Racing-Password-${n}`);
        const clients = await Promise.all(passwords.map(() => bootstrappedClient(app)));

        const responses = await Promise.all(
            clients.map((client, i) =>
                client.post(AUTH_URLS.resetPassword).send({ token, password: passwords[i] }),
            ),
        );

        const statuses = responses.map((r) => r.status).sort();
        expect(statuses).toEqual([200, 410, 410, 410, 410]);
        const winner = passwords[responses.findIndex((r) => r.status === 200)]!;
        expect(await bcrypt.compare(winner, await hashOf())).toBe(true);
        for (const loser of passwords.filter((p) => p !== winner)) {
            expect(await bcrypt.compare(loser, await hashOf())).toBe(false);
        }
        expect(await resetCollection().countDocuments({ tokenHash, usedAt: { $ne: null } })).toBe(
            1,
        );
    });
});

describe('a failure after the link was claimed', () => {
    async function setup() {
        const { user } = await registerTestUser();
        const { token, tokenHash } = await insertPasswordReset(user._id);
        const other = await insertPasswordReset(user._id); // would be deleted by a full success
        const signedIn = await csrfAgent();
        await signInAs(signedIn, user.id);
        return { token, tokenHash, other, signedIn, before: await hashOf() };
    }

    async function expectNothingChanged(s: Awaited<ReturnType<typeof setup>>) {
        expect(await resetCollection().findOne({ tokenHash: s.tokenHash })).toMatchObject({
            usedAt: null,
        });
        expect(await resetCollection().countDocuments({ tokenHash: s.other.tokenHash })).toBe(1);
        expect(await hashOf()).toBe(s.before);
        expect(await sessionCount()).toBeGreaterThan(0);
        expect((await s.signedIn.get(AUTH_URLS.me)).status).toBe(200);
        const again = await bootstrappedClient(app);
        await again
            .post(AUTH_URLS.signIn)
            .send({ email: testUser.email, password: testUser.password })
            .expect(200);
    }

    it('rolls back when saving the password fails', async () => {
        const s = await setup();
        vi.spyOn(usersService, 'setPasswordHash').mockRejectedValueOnce(new Error('boom'));

        const res = await (
            await bootstrappedClient(app)
        )
            .post(AUTH_URLS.resetPassword)
            .send({ token: s.token, password: 'NewPass123!' });

        expect(res.status).toBe(500);
        expect(res.body).toEqual({ message: 'Something went wrong.' });
        await expectNothingChanged(s);
    });

    it('rolls back the claim and the new hash when a later step fails', async () => {
        const s = await setup();
        vi.spyOn(authRepository, 'deleteOpenResetsExcept').mockRejectedValueOnce(new Error('boom'));

        const res = await (
            await bootstrappedClient(app)
        )
            .post(AUTH_URLS.resetPassword)
            .send({ token: s.token, password: 'NewPass123!' });

        expect(res.status).toBe(500);
        await expectNothingChanged(s);
    });

    it('rolls back everything when ending the sessions fails, and the link works on retry', async () => {
        const s = await setup();
        vi.spyOn(authRepository, 'deleteUserSessions').mockRejectedValueOnce(new Error('boom'));
        const client = await bootstrappedClient(app);

        const failed = await client
            .post(AUTH_URLS.resetPassword)
            .send({ token: s.token, password: 'NewPass123!' });
        expect(failed.status).toBe(500);
        await expectNothingChanged(s);

        const retry = await (
            await bootstrappedClient(app)
        )
            .post(AUTH_URLS.resetPassword)
            .send({ token: s.token, password: 'NewPass123!' });
        expect(retry.status).toBe(200);
        expect((await s.signedIn.get(AUTH_URLS.me)).status).toBe(401);
    });
});
