import bcrypt from 'bcryptjs';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { usersService } from '../../users/service/index.js';
import { UserModel } from '../../users/db/user.model.js';
import { csrfAgent, registerTestUser, testUser } from './auth.helpers.js';
import { AUTH_URLS } from '../rest/v1/paths.js';
import { authService } from '../service/index.js';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../../tests/logCapture.js';

const ana = {
    firstName: 'Ana',
    lastName: 'Reyes',
    email: 'ana.reyes@example.com',
    password: 'Password123!',
};
const register = async (body: unknown) =>
    (await csrfAgent()).post(AUTH_URLS.register).send(body as object);
// The stored document as MongoDB holds it (no model, so nothing is hidden)
const stored = (email: string) => UserModel.collection.findOne({ email });

describe(`POST ${AUTH_URLS.register}`, () => {
    it('answers 201 { user: { id, name, email, role } } and nothing else', async () => {
        const res = await register(ana);

        expect(res.status).toBe(201);
        expect(Object.keys(res.body)).toEqual(['user']);
        expect(res.body.user).toEqual({
            id: expect.stringMatching(/^[0-9a-f]{24}$/),
            name: 'Ana Reyes',
            email: ana.email,
            role: 'customer',
        });
        expect(res.headers['cache-control']).toBe('no-store');
        expect(res.text).not.toMatch(/password|hash/i);
    });

    it('trims and lowercases the email, and trims the names', async () => {
        const res = await register({
            ...ana,
            firstName: '  Ana  ',
            lastName: ' Reyes ',
            email: '  Ana.Reyes@Example.COM ',
        });

        expect(res.status).toBe(201);
        expect(res.body.user).toMatchObject({ name: 'Ana Reyes', email: ana.email });
    });

    it('stores firstName, lastName and a bcrypt passwordHash, and no name or password', async () => {
        const res = await register(ana);

        const doc = await stored(ana.email);
        expect(doc).toMatchObject({
            _id: expect.anything(),
            firstName: 'Ana',
            lastName: 'Reyes',
            email: ana.email,
            role: 'customer',
            createdAt: expect.any(Date),
            updatedAt: expect.any(Date),
        });
        expect(String(doc!._id)).toBe(res.body.user.id);
        expect(doc).not.toHaveProperty('name');
        expect(doc).not.toHaveProperty('password');
        expect(doc!['passwordHash']).toMatch(/^\$2[aby]\$10\$/); // bcrypt, cost 10
        expect(doc!['passwordHash']).not.toBe(ana.password);
        expect(await bcrypt.compare(ana.password, doc!['passwordHash'] as string)).toBe(true);
    });

    it('creates a customer even when the body asks for admin', async () => {
        const res = await register({ ...ana, role: 'admin', roles: ['admin'] });

        expect(res.status).toBe(201);
        expect(res.body.user.role).toBe('customer');
        expect((await stored(ana.email))!['role']).toBe('customer');
    });

    it('accepts a 254-character email and a name of 50 characters', async () => {
        const email = `${'a'.repeat(254 - '@example.com'.length)}@example.com`;
        expect(email).toHaveLength(254);

        const res = await register({ ...ana, email, firstName: 'A'.repeat(50) });

        expect(res.status).toBe(201);
        expect(res.body.user.email).toBe(email);
    });

    it('accepts a 72-byte password and keeps all 72 bytes (a 73rd byte would be a different password)', async () => {
        const ascii = 'p'.repeat(72);
        const multibyte = '€'.repeat(24); // 3 bytes each, 72 bytes in total
        expect(Buffer.byteLength(multibyte)).toBe(72);

        const first = await register({ ...ana, email: 'ascii@example.com', password: ascii });
        const second = await register({ ...ana, email: 'euro@example.com', password: multibyte });

        expect([first.status, second.status]).toEqual([201, 201]);
        const hash = (await stored('ascii@example.com'))!['passwordHash'] as string;
        expect(await bcrypt.compare(ascii, hash)).toBe(true);
        expect(await bcrypt.compare(ascii.slice(0, 71), hash)).toBe(false);
    });

    it.each([
        ['a missing lastName', { ...ana, lastName: undefined }, 'lastName'],
        ['a firstName that is blank after trimming', { ...ana, firstName: '   ' }, 'firstName'],
        ['a lastName of 51 characters', { ...ana, lastName: 'R'.repeat(51) }, 'lastName'],
        ['a firstName of 51 characters', { ...ana, firstName: 'A'.repeat(51) }, 'firstName'],
        ['a bad email', { ...ana, email: 'not-an-email' }, 'email'],
        [
            'an email of 255 characters',
            { ...ana, email: `${'a'.repeat(243)}@example.com` },
            'email',
        ],
        ['a missing password', { ...ana, password: undefined }, 'password'],
        ['a 7-byte password', { ...ana, password: 'a'.repeat(7) }, 'password'],
        ['a 73-byte password', { ...ana, password: 'a'.repeat(73) }, 'password'],
        ['a 75-byte password of 25 euro signs', { ...ana, password: '€'.repeat(25) }, 'password'],
    ])('rejects %s with 422 and errors.%s', async (_label, body, field) => {
        const res = await register(body);

        expect(res.status).toBe(422);
        expect(res.body.message).toBe('Check the highlighted fields.');
        expect(res.body.errors).toHaveProperty(field);
        expect(await UserModel.countDocuments()).toBe(0);
    });

    it('answers 422 for a body that has only `name`, naming both missing fields', async () => {
        const res = await register({ name: 'Ana Reyes', email: ana.email, password: ana.password });

        expect(res.status).toBe(422);
        expect(Object.keys(res.body.errors).sort()).toEqual(['firstName', 'lastName']);
    });

    it('rejects a duplicate email with 409 and errors.email, also in another case or with spaces', async () => {
        await registerTestUser(); // seed via service
        const same = await register(testUser); // hit the route
        const variant = await register({
            ...testUser,
            email: `  ${testUser.email.toUpperCase()} `,
        });

        for (const res of [same, variant]) {
            expect(res.status).toBe(409);
            expect(res.body).toEqual({
                message: 'An account with this email already exists.',
                errors: { email: 'An account with this email already exists.' },
            });
        }
        expect(await UserModel.countDocuments()).toBe(1);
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

    it('is 403 without a CSRF token, and creates no user', async () => {
        const client = await csrfAgent();
        client.token = undefined;

        const res = await client.post(AUTH_URLS.register).send(ana);

        expect(res.status).toBe(403);
        expect(res.body).toEqual({ message: 'Invalid CSRF token.' });
        expect(await UserModel.countDocuments()).toBe(0);
    });
});

describe('authService.register', () => {
    it('turns a duplicate-key error from the unique index into the 409 email error', async () => {
        await UserModel.init();
        await registerTestUser();
        // Pretend the pre-check missed the user (the race): only the index can reject it now.
        vi.spyOn(usersService, 'existsByEmail').mockResolvedValueOnce(false);

        await expect(authService.register(testUser)).rejects.toMatchObject({
            status: 409,
            errors: { email: expect.any(String) },
        });
    });
});

// Release gate for identity: a sign-up (success or failure) must leave no password, email or
// name in the log, and no password or hash in the response.
describe('register log output', () => {
    const sentinels = [
        'SENTINEL_REG_PW_ebs55',
        'sentinel-reg-ebs55@example.com',
        'SENTINEL_REG_FIRST',
        'SENTINEL_REG_LAST',
    ];
    const body = {
        firstName: sentinels[2],
        lastName: sentinels[3],
        email: sentinels[1],
        password: sentinels[0],
    };
    let logs: LogCapture;
    beforeEach(() => {
        logs = captureLogs();
    });
    afterEach(() => {
        logs.restore();
    });

    it('logs no password, email or name on success (201) or on a duplicate (409)', async () => {
        const first = await register(body);
        const second = await register(body);

        expect([first.status, second.status]).toEqual([201, 409]);
        expect(first.text).not.toMatch(/SENTINEL_REG_PW|passwordHash|"password"/);
        expect(logs.text()).toContain('Request finished');
        expectNoSentinels(logs.text(), sentinels as string[]);
    });

    it('logs no password, email or name on a failed validation (422)', async () => {
        const res = await register({ ...body, email: 'sentinel-reg-ebs55@bad' });

        expect(res.status).toBe(422);
        expect(logs.text()).toContain('Request finished');
        expectNoSentinels(logs.text(), sentinels as string[]);
    });

    it('logs no password, email or name when sign-up fails with an unexpected error', async () => {
        vi.spyOn(usersService, 'existsByEmail').mockRejectedValueOnce(
            new Error(`db down for ${sentinels[1]} ${sentinels[0]}`),
        );

        const res = await register(body);

        expect(res.status).toBe(500);
        expect(logs.text()).toContain('Unhandled Error');
        expectNoSentinels(logs.text(), sentinels as string[]);
    });
});
