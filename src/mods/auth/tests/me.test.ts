import { describe, expect, it } from 'vitest';
import { UserModel } from '../../users/db/user.model.js';
import { AUTH_URLS } from '../rest/v1/paths.js';
import { csrfAgent, plainClient, signedInClient } from './auth.helpers.js';
import { sessionDoc } from './sessionDocs.js';

const signInRequired = { message: 'Sign in required.' };

describe(`GET ${AUTH_URLS.me}`, () => {
    it('is 401 with no cookie, and with an anonymous session', async () => {
        const none = await plainClient().get(AUTH_URLS.me);
        const anonymous = await (await csrfAgent()).get(AUTH_URLS.me);

        expect(none.status).toBe(401);
        expect(none.body).toEqual(signInRequired);
        expect(anonymous.status).toBe(401);
        expect(anonymous.body).toEqual(signInRequired);
    });

    it('answers { user } for a signed-in customer, with no password or hash', async () => {
        const { client, userId } = await signedInClient({ email: 'me@example.com' });

        const res = await client.get(AUTH_URLS.me);

        expect(res.status).toBe(200);
        expect(Object.keys(res.body)).toEqual(['user']);
        expect(res.body.user).toEqual({
            id: userId,
            name: 'Test User',
            email: 'me@example.com',
            role: 'customer',
            createdAt: expect.any(String),
        });
        expect(res.text).not.toMatch(/password|hash/i);
        expect(res.headers['cache-control']).toBe('no-store');
    });

    it('shows role admin for an administrator', async () => {
        const { client } = await signedInClient({ admin: true });

        const res = await client.get(AUTH_URLS.me);

        expect(res.body.user.role).toBe('admin');
    });

    it('is 401 for a session that sign-out destroyed', async () => {
        const { client } = await signedInClient();
        const stolen = client.copy();
        await client.post(AUTH_URLS.signOut).expect(200);

        expect((await stolen.get(AUTH_URLS.me)).status).toBe(401);
    });

    it('is 401 for a tampered cookie', async () => {
        const { client } = await signedInClient();
        client.cookie = client.cookie!.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));

        const res = await client.get(AUTH_URLS.me);

        expect(res.status).toBe(401);
        expect(res.body).toEqual(signInRequired);
    });

    it('is 401 for a user who was deleted, and removes that session document', async () => {
        const { client, userId } = await signedInClient();
        const sid = client.sid;
        expect(await sessionDoc(sid)).not.toBeNull();
        await UserModel.deleteOne({ _id: userId });

        const res = await client.get(AUTH_URLS.me);

        expect(res.status).toBe(401);
        expect(res.body).toEqual(signInRequired);
        expect(await sessionDoc(sid)).toBeNull();
    });
});
