import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_URLS } from '../rest/v1/paths.js';
import { jpegBytes, pngBytes, signedInClient, storedUser, usePhotoDir } from './account.helpers.js';

const photos = usePhotoDir();

describe('competing photo uploads', () => {
    it('three at once all answer 200 and exactly one file is left, the one photoUrl names', async () => {
        const { client, userId } = await signedInClient();
        const uploads = [pngBytes(100), jpegBytes(200), pngBytes(300)];
        const results = await Promise.all(
            uploads.map((bytes, i) =>
                client
                    .post(ACCOUNT_URLS.profilePhoto)
                    .attach('photo', bytes, { filename: `${i}.png`, contentType: 'image/png' }),
            ),
        );

        expect(results.map((res) => res.status)).toEqual([200, 200, 200]);
        const key = (await storedUser(userId))?.photoUrl as string;
        expect(await photos.files()).toEqual([key]);
        const kept = await readFile(join(photos.dir(), key));
        expect(uploads.some((bytes) => bytes.equals(kept))).toBe(true);
    });

    it('five rounds in a row never leave a second file', async () => {
        const { client, userId } = await signedInClient();
        for (let round = 0; round < 5; round++) {
            await Promise.all(
                [1, 2, 3].map(() =>
                    client
                        .post(ACCOUNT_URLS.profilePhoto)
                        .attach('photo', pngBytes(80), {
                            filename: 'a.png',
                            contentType: 'image/png',
                        })
                        .expect(200),
                ),
            );
            expect(await photos.files()).toEqual([(await storedUser(userId))?.photoUrl]);
        }
    });
});
