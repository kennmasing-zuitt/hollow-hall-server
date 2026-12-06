import { describe, expect, it } from 'vitest';
import { insertUser } from '../../../tests/fixtures/index.js';
import { ACCOUNT_URLS } from '../rest/v1/paths.js';
import { csrfAgent, plainClient, signInAs } from '../../auth/tests/auth.helpers.js';
import { signedInClient, storedUser } from './account.helpers.js';

describe(`GET ${ACCOUNT_URLS.profile}`, () => {
    it('answers 200 { profile } with exactly the six profile keys', async () => {
        const { client, userId } = await signedInClient({ email: 'ana@example.com' });
        const res = await client.get(ACCOUNT_URLS.profile);

        expect(res.status).toBe(200);
        expect(Object.keys(res.body)).toEqual(['profile']);
        expect(Object.keys(res.body.profile).sort()).toEqual([
            'city',
            'email',
            'firstName',
            'lastName',
            'memberSince',
            'mobile',
        ]);
        const doc = await storedUser(userId);
        expect(res.body.profile).toMatchObject({
            firstName: 'Test',
            lastName: 'User',
            email: 'ana@example.com',
            memberSince: (doc?.createdAt as Date).toISOString(),
        });
    });

    it('gives "" for a mobile and a city that were never set', async () => {
        const { client } = await signedInClient();
        const res = await client.get(ACCOUNT_URLS.profile).expect(200);
        expect(res.body.profile.mobile).toBe('');
        expect(res.body.profile.city).toBe('');
    });

    it('reads the city from address.city and the mobile as stored', async () => {
        const user = await insertUser({ mobile: '+639171234567', address: { city: 'Makati' } });
        const client = await csrfAgent();
        await signInAs(client, String(user._id));
        const res = await client.get(ACCOUNT_URLS.profile).expect(200);

        expect(res.body.profile.city).toBe('Makati');
        expect(res.body.profile.mobile).toBe('+639171234567');
        expect((await storedUser(String(user._id)))?.address).toEqual({ city: 'Makati' });
    });

    it('never returns the hash, the role, the id or the photo key', async () => {
        const { client } = await signedInClient();
        const res = await client.get(ACCOUNT_URLS.profile).expect(200);
        const text = JSON.stringify(res.body);
        for (const secret of ['passwordHash', 'password', 'role', '_id', 'photoUrl', 'address']) {
            expect(text).not.toContain(secret);
        }
    });

    it('sends Cache-Control: no-store', async () => {
        const { client } = await signedInClient();
        const res = await client.get(ACCOUNT_URLS.profile).expect(200);
        expect(res.headers['cache-control']).toBe('no-store');
    });

    it('answers 401 with no session', async () => {
        const res = await plainClient().get(ACCOUNT_URLS.profile);
        expect(res.status).toBe(401);
        expect(res.body).toEqual({ message: 'Sign in required.' });
    });

    it('is served by the v2 router too', async () => {
        const { client } = await signedInClient();
        await client.get(ACCOUNT_URLS.profile.replace('/v1/', '/v2/')).expect(200);
    });
});
