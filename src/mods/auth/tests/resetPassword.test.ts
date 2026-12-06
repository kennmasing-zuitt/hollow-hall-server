import bcrypt from 'bcryptjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { insertPasswordReset } from '../../../tests/fixtures/index.js';
import { bootstrappedClient } from '../../../tests/sessionClient.js';
import { UserModel } from '../../users/db/user.model.js';
import { AUTH_URLS } from '../rest/v1/paths.js';
import { registerTestUser, testUser } from './auth.helpers.js';
import { resetApp, resetCollection } from './passwordReset.helpers.js';

const app = resetApp();
const NEW_PASSWORD = 'NewPass123!';
const GONE = { message: 'This reset link has expired or was already used.' };
const BAD_LINK = { message: 'This reset link is not valid.' };

const reset = async (body: unknown) => {
    const client = await bootstrappedClient(app);
    return client.post(AUTH_URLS.resetPassword).send(body as object);
};
const hashOf = async (email = testUser.email): Promise<string> =>
    (await UserModel.findOne({ email }).select('+passwordHash').lean())!.passwordHash;
const signIn = async (password: string) => {
    const client = await bootstrappedClient(app);
    return client.post(AUTH_URLS.signIn).send({ email: testUser.email, password });
};
const usedAtOf = async (tokenHash: string) =>
    (await resetCollection().findOne({ tokenHash }))?.usedAt;

afterEach(() => {
    vi.restoreAllMocks();
});

describe(`POST ${AUTH_URLS.resetPassword}: success`, () => {
    it('sets the new password, marks the link used, and gives no session', async () => {
        const { user } = await registerTestUser();
        const { token, tokenHash } = await insertPasswordReset(user._id);
        const before = await hashOf();

        const res = await reset({ token, password: NEW_PASSWORD });

        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            message: 'Your password has been reset. Sign in with your new password.',
        });
        expect(res.headers['cache-control']).toBe('no-store');
        expect(JSON.stringify(res.body)).not.toContain(token);
        expect(await hashOf()).not.toBe(before);
        expect(await bcrypt.compare(NEW_PASSWORD, await hashOf())).toBe(true);
        expect(await usedAtOf(tokenHash)).toBeInstanceOf(Date);
        expect((await signIn(testUser.password)).status).toBe(401); // the old password
        expect((await signIn(NEW_PASSWORD)).status).toBe(200);
    });

    it('accepts 8 bytes and 72 bytes (multibyte)', async () => {
        const { user } = await registerTestUser();
        const first = await insertPasswordReset(user._id);
        expect((await reset({ token: first.token, password: 'Abcdefg1' })).status).toBe(200);

        const second = await insertPasswordReset(user._id);
        const long = 'é'.repeat(36); // 72 bytes
        expect((await reset({ token: second.token, password: long })).status).toBe(200);
        expect(await bcrypt.compare(long, await hashOf())).toBe(true);
    });

    it('deletes the user’s other open links and keeps other users’ links', async () => {
        const { user } = await registerTestUser();
        const other = await registerTestUser({ email: 'other@example.com' });
        const target = await insertPasswordReset(user._id);
        await insertPasswordReset(user._id);
        await insertPasswordReset(user._id);
        const previouslyUsed = await insertPasswordReset(user._id, { usedAt: new Date() });
        const othersLink = await insertPasswordReset(other.user._id);

        await reset({ token: target.token, password: NEW_PASSWORD }).then((res) =>
            expect(res.status).toBe(200),
        );

        const left = (await resetCollection().find({}).toArray()).map((d) => d.tokenHash).sort();
        expect(left).toEqual(
            [target.tokenHash, previouslyUsed.tokenHash, othersLink.tokenHash].sort(),
        );
    });

    it('answers 410 to a second use of the same link', async () => {
        const { user } = await registerTestUser();
        const { token } = await insertPasswordReset(user._id);

        expect((await reset({ token, password: NEW_PASSWORD })).status).toBe(200);
        const again = await reset({ token, password: 'AnotherPass456!' });

        expect(again.status).toBe(410);
        expect(again.body).toEqual(GONE);
        expect((await signIn(NEW_PASSWORD)).status).toBe(200);
    });
});

describe(`POST ${AUTH_URLS.resetPassword}: failures`, () => {
    it('is 400 for a missing or malformed token, with no password work and no change', async () => {
        const { user } = await registerTestUser();
        const { tokenHash } = await insertPasswordReset(user._id);
        const hash = vi.spyOn(bcrypt, 'hash');
        const valid = 'A'.repeat(43);
        const bodies: unknown[] = [
            { password: NEW_PASSWORD },
            { token: 123, password: NEW_PASSWORD },
            { token: null, password: NEW_PASSWORD },
            { token: { $ne: '' }, password: NEW_PASSWORD },
            { token: [valid], password: NEW_PASSWORD },
            { token: '', password: NEW_PASSWORD },
            { token: 'short', password: NEW_PASSWORD },
            { token: 'A'.repeat(42), password: NEW_PASSWORD },
            { token: 'A'.repeat(44), password: NEW_PASSWORD },
            { token: `${'A'.repeat(42)}+`, password: NEW_PASSWORD },
            { token: ` ${valid}`, password: NEW_PASSWORD },
            { token: 'é'.repeat(43), password: NEW_PASSWORD },
            // the token is checked first: a bad token with a bad password is still 400
            { token: 'short', password: 'x' },
            {},
        ];

        for (const body of bodies) {
            const res = await reset(body);
            expect(res.status, JSON.stringify(body)).toBe(400);
            expect(res.body).toEqual(BAD_LINK);
        }

        expect(hash).not.toHaveBeenCalled();
        expect(await usedAtOf(tokenHash)).toBeNull();
        expect((await signIn(testUser.password)).status).toBe(200);
    });

    it('is 422 for a bad password, and the link stays usable', async () => {
        const { user } = await registerTestUser();
        const { token, tokenHash } = await insertPasswordReset(user._id);
        const hash = vi.spyOn(bcrypt, 'hash');
        const cases: [string, unknown][] = [
            ['7 bytes', { token, password: 'Abcdef1' }],
            ['73 bytes (multibyte)', { token, password: `a${'é'.repeat(36)}` }],
            ['empty', { token, password: '' }],
            ['missing', { token }],
            ['not a string', { token, password: 12345678 }],
        ];

        for (const [name, body] of cases) {
            const res = await reset(body);
            expect(res.status, name).toBe(422);
            expect(res.body, name).toMatchObject({ errors: { password: expect.any(String) } });
        }

        expect(hash).not.toHaveBeenCalled();
        expect(await usedAtOf(tokenHash)).toBeNull();
        expect((await reset({ token, password: NEW_PASSWORD })).status).toBe(200);
    });

    it('is 410 for a used link, an expired link and an unknown token, with no password work', async () => {
        const { user } = await registerTestUser();
        const used = await insertPasswordReset(user._id, { usedAt: new Date() });
        const expired = await insertPasswordReset(user._id, {
            expiresAt: new Date(Date.now() - 1000),
        });
        // The TTL index only removes it about a minute later: the API must refuse it before that.
        expect(await usedAtOf(expired.tokenHash)).toBeNull();
        const hash = vi.spyOn(bcrypt, 'hash');
        const before = await hashOf();

        for (const token of [used.token, expired.token, 'A'.repeat(43)]) {
            const res = await reset({ token, password: NEW_PASSWORD });
            expect(res.status).toBe(410);
            expect(res.body).toEqual(GONE);
        }

        expect(hash).not.toHaveBeenCalled();
        expect(await hashOf()).toBe(before);
        expect(await usedAtOf(expired.tokenHash)).toBeNull();
    });

    it('is 410 for a link whose user no longer exists, and does not mark it used', async () => {
        const { user } = await registerTestUser();
        const { token, tokenHash } = await insertPasswordReset(user._id);
        await UserModel.deleteOne({ _id: user._id });

        const res = await reset({ token, password: NEW_PASSWORD });

        expect(res.status).toBe(410);
        expect(await usedAtOf(tokenHash)).toBeNull(); // the claim rolled back
    });

    it('is 403 without a CSRF token and changes nothing', async () => {
        const { user } = await registerTestUser();
        const { token, tokenHash } = await insertPasswordReset(user._id);
        const client = await bootstrappedClient(app);
        client.token = undefined;

        const res = await client
            .post(AUTH_URLS.resetPassword)
            .send({ token, password: NEW_PASSWORD });

        expect(res.status).toBe(403);
        expect(res.body).toEqual({ message: 'Invalid CSRF token.' });
        expect(await usedAtOf(tokenHash)).toBeNull();
        expect((await signIn(testUser.password)).status).toBe(200);
    });
});
