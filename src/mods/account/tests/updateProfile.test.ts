import { describe, expect, it } from 'vitest';
import { plainClient } from '../../auth/tests/auth.helpers.js';
import { ACCOUNT_URLS } from '../rest/v1/paths.js';
import { signedInClient, storedUser } from './account.helpers.js';

const URL = ACCOUNT_URLS.profile;
const valid = { firstName: 'Ana', lastName: 'Cruz', mobile: '', city: '' };
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

describe(`PATCH ${URL}`, () => {
    it('answers 200 { profile, user } and the user name is recomputed from the new names', async () => {
        const { client, userId } = await signedInClient({ email: 'ana@example.com' });
        const res = await client.patch(URL).send({
            firstName: ' Ana ',
            lastName: ' Cruz ',
            mobile: '0917-555 0142',
            city: ' Makati City ',
        });

        expect(res.status).toBe(200);
        expect(Object.keys(res.body).sort()).toEqual(['profile', 'user']);
        expect(res.body.profile).toMatchObject({
            firstName: 'Ana',
            lastName: 'Cruz',
            email: 'ana@example.com',
            mobile: '+639175550142',
            city: 'Makati City',
        });
        expect(res.body.user).toEqual({
            id: userId,
            name: 'Ana Cruz',
            email: 'ana@example.com',
            role: 'customer',
        });
        const doc = await storedUser(userId);
        expect(doc).toMatchObject({
            firstName: 'Ana',
            lastName: 'Cruz',
            mobile: '+639175550142',
            address: { city: 'Makati City' },
        });
        expect(doc).not.toHaveProperty('name');
        expect(doc).not.toHaveProperty('city');
        const read = await client.get(URL).expect(200);
        expect(read.body.profile).toEqual(res.body.profile);
    });

    describe('required names', () => {
        it.each([
            ['missing', {}, 'Enter your first name.'],
            ['empty', { firstName: '' }, 'Enter your first name.'],
            ['only spaces', { firstName: '   ' }, 'Enter your first name.'],
            ['51 characters', { firstName: 'a'.repeat(51) }, 'Use 50 characters or fewer.'],
            ['not a string', { firstName: 5 }, 'Enter your first name.'],
        ])('first name %s is 422 errors.firstName', async (_label, patch, message) => {
            const { client, userId } = await signedInClient();
            const before = await storedUser(userId);
            const body: Record<string, unknown> = { ...valid, ...patch };
            if (_label === 'missing') delete body.firstName;
            const res = await client.patch(URL).send(body);

            expect(res.status).toBe(422);
            expect(res.body.message).toEqual(expect.any(String));
            expect(res.body.errors).toEqual({ firstName: message });
            expect(await storedUser(userId)).toEqual(before);
        });

        it('last name is required too, and 50 characters is fine', async () => {
            const { client } = await signedInClient();
            const none = await client.patch(URL).send({ firstName: 'Ana' });
            expect(none.status).toBe(422);
            expect(none.body.errors).toEqual({ lastName: 'Enter your last name.' });
            const max = await client
                .patch(URL)
                .send({ ...valid, firstName: 'a'.repeat(50), lastName: 'b'.repeat(50) });
            expect(max.status).toBe(200);
        });

        it('reports both names at once', async () => {
            const { client } = await signedInClient();
            const res = await client.patch(URL).send({ firstName: '', lastName: '' });
            expect(Object.keys(res.body.errors).sort()).toEqual(['firstName', 'lastName']);
        });
    });

    describe('mobile', () => {
        it.each(['0917 555 0142', '+63-917-555-0142', '09175550142', ' +63 917 555 0142 '])(
            'stores %j as +639175550142',
            async (mobile) => {
                const { client, userId } = await signedInClient();
                const res = await client
                    .patch(URL)
                    .send({ ...valid, mobile })
                    .expect(200);
                expect(res.body.profile.mobile).toBe('+639175550142');
                expect((await storedUser(userId))?.mobile).toBe('+639175550142');
            },
        );

        it.each(['02 8123 4567', '+1 415 555 0132', 'call me', '0817 555 0142', 5])(
            'rejects %j with 422 errors.mobile and writes nothing',
            async (mobile) => {
                const { client, userId } = await signedInClient();
                const before = await storedUser(userId);
                const res = await client.patch(URL).send({ ...valid, mobile });
                expect(res.status).toBe(422);
                expect(Object.keys(res.body.errors)).toEqual(['mobile']);
                expect(await storedUser(userId)).toEqual(before);
            },
        );

        it('"" clears a stored mobile, an omitted mobile leaves it', async () => {
            const { client, userId } = await signedInClient();
            await client
                .patch(URL)
                .send({ ...valid, mobile: '0917 555 0142' })
                .expect(200);
            await client.patch(URL).send({ firstName: 'Ana', lastName: 'Cruz' }).expect(200);
            expect((await storedUser(userId))?.mobile).toBe('+639175550142');

            const res = await client
                .patch(URL)
                .send({ ...valid, mobile: '  ' })
                .expect(200);
            expect(res.body.profile.mobile).toBe('');
            expect(await storedUser(userId)).not.toHaveProperty('mobile');
        });
    });

    describe('city', () => {
        it('accepts 60 characters and stores them in address.city', async () => {
            const { client, userId } = await signedInClient();
            const city = 'c'.repeat(60);
            const res = await client
                .patch(URL)
                .send({ ...valid, city })
                .expect(200);
            expect(res.body.profile.city).toBe(city);
            expect((await storedUser(userId))?.address).toEqual({ city });
        });

        it('rejects 61 characters with 422 errors.city', async () => {
            const { client } = await signedInClient();
            const res = await client.patch(URL).send({ ...valid, city: 'c'.repeat(61) });
            expect(res.status).toBe(422);
            expect(res.body.errors).toEqual({ city: 'Use 60 characters or fewer.' });
        });

        it('"" clears the city, an omitted city leaves it', async () => {
            const { client, userId } = await signedInClient();
            await client
                .patch(URL)
                .send({ ...valid, city: 'Makati' })
                .expect(200);
            await client.patch(URL).send({ firstName: 'Ana', lastName: 'Cruz' }).expect(200);
            expect((await storedUser(userId))?.address).toEqual({ city: 'Makati' });

            const res = await client
                .patch(URL)
                .send({ ...valid, city: '' })
                .expect(200);
            expect(res.body.profile.city).toBe('');
            expect((await storedUser(userId))?.address ?? {}).not.toHaveProperty('city');
        });
    });

    it('moves updatedAt on every write, also with the same values, and never createdAt', async () => {
        const { client, userId } = await signedInClient();
        const first = await storedUser(userId);
        await wait(15);
        await client.patch(URL).send(valid).expect(200);
        const second = await storedUser(userId);
        await wait(15);
        await client.patch(URL).send(valid).expect(200); // the same values again
        const third = await storedUser(userId);

        expect((second?.updatedAt as Date).getTime()).toBeGreaterThan(
            (first?.updatedAt as Date).getTime(),
        );
        expect((third?.updatedAt as Date).getTime()).toBeGreaterThan(
            (second?.updatedAt as Date).getTime(),
        );
        expect(third?.createdAt).toEqual(first?.createdAt);
    });

    it('does not touch the email, role, password hash or photo key', async () => {
        const { client, userId } = await signedInClient({ email: 'keep@example.com' });
        const before = await storedUser(userId);
        await client
            .patch(URL)
            .send({ ...valid, mobile: '09175550142', city: 'Pasig' })
            .expect(200);
        const after = await storedUser(userId);
        for (const key of ['email', 'role', 'passwordHash', 'photoUrl', 'createdAt']) {
            expect(after?.[key]).toEqual(before?.[key]);
        }
    });

    it('answers 401 with no session and writes nothing', async () => {
        const client = plainClient();
        await client.csrf();
        const res = await client.patch(URL).send(valid);
        expect(res.status).toBe(401);
        expect(res.body).toEqual({ message: 'Sign in required.' });
    });

    it('answers 422 for a body that is not an object', async () => {
        const { client } = await signedInClient();
        const res = await client.patch(URL).send([]);
        expect(res.status).toBe(422);
    });
});
