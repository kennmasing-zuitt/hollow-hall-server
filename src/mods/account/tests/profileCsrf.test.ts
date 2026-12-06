import { describe, expect, it } from 'vitest';
import { ACCOUNT_URLS } from '../rest/v1/paths.js';
import { pngBytes, signedInClient, storedUser, usePhotoDir } from './account.helpers.js';

const photos = usePhotoDir();
const valid = { firstName: 'Changed', lastName: 'Cruz', mobile: '', city: '' };

describe('CSRF on the profile writes', () => {
    it.each(['none', 'stale', 'foreign'] as const)(
        'PATCH and POST photo with %s token are 403 { message } and change nothing',
        async (kind) => {
            const { client, userId } = await signedInClient();
            const other = await signedInClient({ email: 'other@example.com' });
            const before = await storedUser(userId);
            client.token =
                kind === 'none' ? undefined : kind === 'stale' ? 'stale-token' : other.client.token;

            const patch = await client.patch(ACCOUNT_URLS.profile).send(valid);
            const upload = await client
                .post(ACCOUNT_URLS.profilePhoto)
                .attach('photo', pngBytes(), { filename: 'a.png', contentType: 'image/png' });

            for (const res of [patch, upload]) {
                expect(res.status).toBe(403);
                expect(res.body).toEqual({ message: 'Invalid CSRF token.' });
            }
            expect(await storedUser(userId)).toEqual(before);
            expect(await photos.files()).toEqual([]);
        },
    );

    it('a GET needs no token', async () => {
        const { client } = await signedInClient();
        client.token = undefined;
        await client.get(ACCOUNT_URLS.profile).expect(200);
    });
});
