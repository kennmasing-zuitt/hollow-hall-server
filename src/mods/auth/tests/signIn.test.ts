import bcrypt from 'bcryptjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUTH_URLS } from '../rest/v1/paths.js';
import { csrfAgent, registerTestUser, testUser } from './auth.helpers.js';

const wrong = { message: 'Wrong email or password.' };

afterEach(() => {
    vi.restoreAllMocks();
});

describe(`POST ${AUTH_URLS.signIn}`, () => {
    it('answers 200 with { user } of exactly id, name, email, role and leaks nothing else', async () => {
        const { user } = await registerTestUser();
        const client = await csrfAgent();

        const res = await client
            .post(AUTH_URLS.signIn)
            .send({ email: ` ${testUser.email.toUpperCase()} `, password: testUser.password });

        expect(res.status).toBe(200);
        expect(Object.keys(res.body)).toEqual(['user']);
        expect(Object.keys(res.body.user).sort()).toEqual(['email', 'id', 'name', 'role']);
        expect(res.body.user).toEqual({
            id: user.id,
            name: 'Test User',
            email: testUser.email,
            role: 'customer',
        });
        expect(res.headers['cache-control']).toBe('no-store');
        const text = JSON.stringify(res.body).toLowerCase();
        for (const word of ['passwordhash', 'password', 'token', 'csrf', 'sid', '$2']) {
            expect(text).not.toContain(word);
        }
    });

    it('answers 401 with the same body for an unknown email and for a wrong password', async () => {
        await registerTestUser();
        const client = await csrfAgent();
        const sid = client.sid;

        const unknown = await client
            .post(AUTH_URLS.signIn)
            .send({ email: 'nobody@example.com', password: testUser.password });
        const badPassword = await client
            .post(AUTH_URLS.signIn)
            .send({ email: testUser.email, password: 'WrongPass1!' });

        expect(unknown.status).toBe(401);
        expect(badPassword.status).toBe(401);
        expect(unknown.body).toEqual(wrong);
        expect(badPassword.body).toEqual(wrong);
        // no new session, still signed out
        expect(client.sid).toBe(sid);
        expect((await client.get(AUTH_URLS.me)).status).toBe(401);
    });

    it.each([
        ['no email', { password: 'x' }, 'email'],
        ['a bad email', { email: 'bad', password: 'x' }, 'email'],
        ['no password', { email: 'a@example.com' }, 'password'],
        ['an empty password', { email: 'a@example.com', password: '' }, 'password'],
        ['a password that is not a string', { email: 'a@example.com', password: 42 }, 'password'],
    ])('rejects %s with 422 and errors.%s', async (_label, body, field) => {
        const res = await (await csrfAgent()).post(AUTH_URLS.signIn).send(body);

        expect(res.status).toBe(422);
        expect(res.body.message).toBe('Check the highlighted fields.');
        expect(res.body.errors).toHaveProperty(field);
    });

    it('checks the CSRF token before any password work: 403 and no bcrypt call', async () => {
        await registerTestUser();
        const compare = vi.spyOn(bcrypt, 'compare');
        const body = { email: testUser.email, password: testUser.password };
        const owner = await csrfAgent();
        const other = await csrfAgent();

        const none = await owner.post(AUTH_URLS.signIn).unset('X-CSRF-Token').send(body);
        owner.token = 'not-the-token';
        const wrongToken = await owner.post(AUTH_URLS.signIn).send(body);
        owner.token = other.token; // the token of another session
        const foreign = await owner.post(AUTH_URLS.signIn).send(body);

        for (const res of [none, wrongToken, foreign]) {
            expect(res.status).toBe(403);
            expect(res.body).toEqual({ message: 'Invalid CSRF token.' });
        }
        expect(compare).not.toHaveBeenCalled();
        owner.token = (await owner.csrf()) && owner.token;
        await owner.post(AUTH_URLS.signIn).send(body).expect(200);
    });

    it('is 403 when the client has no session at all', async () => {
        const res = await (await csrfAgent()).copy().post(AUTH_URLS.signIn).unset('Cookie').send({
            email: testUser.email,
            password: testUser.password,
        });

        expect(res.status).toBe(403);
    });

    it('compares with async bcrypt, once, and never compareSync', async () => {
        await registerTestUser();
        const compare = vi.spyOn(bcrypt, 'compare');
        const compareSync = vi.spyOn(bcrypt, 'compareSync');

        await (
            await csrfAgent()
        )
            .post(AUTH_URLS.signIn)
            .send({ email: testUser.email, password: testUser.password })
            .expect(200);

        expect(compare).toHaveBeenCalledTimes(1);
        expect(compareSync).not.toHaveBeenCalled();
    });

    it('compares once for an unknown email too (the dummy hash), so both failures cost the same', async () => {
        const compare = vi.spyOn(bcrypt, 'compare');

        await (
            await csrfAgent()
        )
            .post(AUTH_URLS.signIn)
            .send({ email: 'nobody@example.com', password: 'Whatever123!' })
            .expect(401);

        expect(compare).toHaveBeenCalledTimes(1);
    });

    it('signs in an admin with role admin', async () => {
        const { user } = await registerTestUser({ email: 'admin@example.com' });
        const { usersService } = await import('../../users/service/index.js');
        await usersService.setRole(user.id, 'admin');

        const res = await (
            await csrfAgent()
        )
            .post(AUTH_URLS.signIn)
            .send({ email: 'admin@example.com', password: testUser.password })
            .expect(200);

        expect(res.body.user.role).toBe('admin');
    });
});
