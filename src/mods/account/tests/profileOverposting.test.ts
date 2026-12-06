import { describe, expect, it } from 'vitest';
import { ACCOUNT_URLS } from '../rest/v1/paths.js';
import { signedInClient, storedUser } from './account.helpers.js';

const URL = ACCOUNT_URLS.profile;
const valid = { firstName: 'Ana', lastName: 'Cruz', mobile: '', city: '' };
const FORBIDDEN = 'This field cannot be changed.';

describe(`PATCH ${URL} overposting`, () => {
    it.each([
        ['email', 'other@example.com'],
        ['role', 'admin'],
        ['password', 'Password999!'],
        ['passwordHash', '$2b$10$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'],
        ['_id', '64b000000000000000000001'],
        ['id', '64b000000000000000000001'],
        ['createdAt', '2000-01-01T00:00:00.000Z'],
        ['updatedAt', '2000-01-01T00:00:00.000Z'],
        ['memberSince', '2000-01-01T00:00:00.000Z'],
        ['userId', '64b000000000000000000001'],
        ['name', 'Someone Else'],
        ['photoUrl', 'x.png'],
        ['address', { city: 'Elsewhere' }],
    ])('%s is 422 errors.%s "cannot be changed" and nothing is written', async (key, value) => {
        const { client, userId } = await signedInClient({ email: 'mine@example.com' });
        const before = await storedUser(userId);
        const res = await client.patch(URL).send({ ...valid, [key]: value });

        expect(res.status).toBe(422);
        expect(res.body.errors).toEqual({ [key]: FORBIDDEN });
        expect(await storedUser(userId)).toEqual(before); // including updatedAt
    });

    it('any other unknown key is 422 too', async () => {
        const { client, userId } = await signedInClient();
        const before = await storedUser(userId);
        const res = await client
            .patch(URL)
            .send({ ...valid, nickname: 'x', $set: { role: 'admin' } });

        expect(res.status).toBe(422);
        expect(res.body.errors).toEqual({ nickname: 'Unknown field.', $set: 'Unknown field.' });
        expect(await storedUser(userId)).toEqual(before);
    });

    it('reports the forbidden key together with a field error', async () => {
        const { client } = await signedInClient();
        const res = await client
            .patch(URL)
            .send({ ...valid, firstName: '', email: 'x@example.com' });
        expect(res.status).toBe(422);
        expect(Object.keys(res.body.errors).sort()).toEqual(['email', 'firstName']);
    });

    it('a body that names someone else as the owner still changes only the signed-in user', async () => {
        const a = await signedInClient({ email: 'a@example.com' });
        const b = await signedInClient({ email: 'b@example.com' });
        const bBefore = await storedUser(b.userId);

        await a.client
            .patch(URL)
            .send({ ...valid, firstName: 'Changed' })
            .expect(200);
        await a.client
            .patch(URL)
            .send({ ...valid, userId: b.userId })
            .expect(422);
        await a.client
            .patch(URL)
            .send({ ...valid, _id: b.userId })
            .expect(422);

        expect(await storedUser(b.userId)).toEqual(bBefore);
        expect((await storedUser(a.userId))?.firstName).toBe('Changed');
    });
});
