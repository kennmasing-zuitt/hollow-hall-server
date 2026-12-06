import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usersService } from '../../users/service/index.js';
import { plainClient } from '../../auth/tests/auth.helpers.js';
import { ACCOUNT_URLS } from '../rest/v1/paths.js';
import { setPhotoStorage, type PhotoStorage } from '../storage/index.js';
import {
    FIVE_MIB,
    jpegBytes,
    pngBytes,
    signedInClient,
    storedUser,
    usePhotoDir,
} from './account.helpers.js';

const URL = ACCOUNT_URLS.profilePhoto;
const photos = usePhotoDir();
const png = { filename: 'me.png', contentType: 'image/png' };
const KEY = /^[a-f0-9]{32}\.(jpg|png)$/;
const photoKey = async (id: string) => (await storedUser(id))?.photoUrl as string | undefined;
// A body must hold no path, stack or multer text
const expectSafeBody = (body: unknown) =>
    expect(JSON.stringify(body)).not.toMatch(/multer|busboy|\/home|\/tmp|\.png|\.jpg|stack| at /i);

afterEach(() => {
    vi.restoreAllMocks();
});

describe(`POST ${URL}`, () => {
    it('stores a PNG: 200 { ok: true }, the key is saved and the file holds the same bytes', async () => {
        const { client, userId } = await signedInClient();
        const bytes = pngBytes(2000);
        const res = await client.post(URL).attach('photo', bytes, png);

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ ok: true });
        const key = await photoKey(userId);
        expect(key).toMatch(KEY);
        expect(key).toMatch(/\.png$/);
        expect(await photos.files()).toEqual([key]);
        expect(await readFile(join(photos.dir(), key!))).toEqual(bytes);
    });

    it('stores a JPEG as .jpg', async () => {
        const { client, userId } = await signedInClient();
        await client
            .post(URL)
            .attach('photo', jpegBytes(), { filename: 'me.jpeg', contentType: 'image/jpeg' })
            .expect(200);
        expect(await photoKey(userId)).toMatch(/\.jpg$/);
    });

    it('names the file by its content, not by what the client says', async () => {
        const { client, userId } = await signedInClient();
        await client
            .post(URL)
            .attach('photo', jpegBytes(), { filename: '../../evil.png', contentType: 'image/png' })
            .expect(200);
        const key = (await photoKey(userId))!;
        expect(key).toMatch(/\.jpg$/);
        expect(key).not.toContain('evil');
        expect(await photos.files()).toEqual([key]);
    });

    it('a replacement removes the old file and keeps one', async () => {
        const { client, userId } = await signedInClient();
        await client.post(URL).attach('photo', pngBytes(), png).expect(200);
        const first = (await photoKey(userId))!;
        await client
            .post(URL)
            .attach('photo', jpegBytes(), { filename: 'b.jpg', contentType: 'image/jpeg' })
            .expect(200);
        const second = (await photoKey(userId))!;

        expect(second).not.toBe(first);
        expect(await photos.files()).toEqual([second]);
    });

    it('moves updatedAt of the user', async () => {
        const { client, userId } = await signedInClient();
        const before = (await storedUser(userId))?.updatedAt as Date;
        await new Promise((done) => setTimeout(done, 15));
        await client.post(URL).attach('photo', pngBytes(), png).expect(200);
        expect(((await storedUser(userId))?.updatedAt as Date).getTime()).toBeGreaterThan(
            before.getTime(),
        );
    });

    describe('size', () => {
        it('accepts exactly 5 MiB', async () => {
            const { client } = await signedInClient();
            await client.post(URL).attach('photo', pngBytes(FIVE_MIB), png).expect(200);
        });

        it('rejects 5 MiB + 1 byte with 422, stores no file and keeps the old photo', async () => {
            const { client, userId } = await signedInClient();
            await client.post(URL).attach('photo', pngBytes(), png).expect(200);
            const old = await photoKey(userId);
            const res = await client.post(URL).attach('photo', pngBytes(FIVE_MIB + 1), png);

            expect(res.status).toBe(422);
            expect(res.body).toEqual({
                message: 'That photo is over 5 MB.',
                errors: { photo: 'That photo is over 5 MB.' },
            });
            expect(await photoKey(userId)).toBe(old);
            expect(await photos.files()).toEqual([old]);
        });
    });

    describe('wrong requests are 422 { message, errors: { photo } }', () => {
        it('no file at all (a multipart body with no parts)', async () => {
            const { client } = await signedInClient();
            const res = await client
                .post(URL)
                .set('Content-Type', 'multipart/form-data; boundary=xyz')
                .send('--xyz--\r\n');
            expect(res.status).toBe(422);
            expect(res.body.errors).toEqual({ photo: 'Choose a photo to upload.' });
        });

        it('a JSON body', async () => {
            const { client } = await signedInClient();
            const res = await client.post(URL).send({ photo: 'abc' });
            expect(res.status).toBe(422);
            expect(res.body.errors).toEqual({ photo: 'Choose a photo to upload.' });
        });

        it('no body', async () => {
            const { client } = await signedInClient();
            await client.post(URL).expect(422);
        });

        it('the wrong field name', async () => {
            const { client } = await signedInClient();
            const res = await client.post(URL).attach('avatar', pngBytes(), png);
            expect(res.status).toBe(422);
            expect(Object.keys(res.body.errors)).toEqual(['photo']);
            expect(await photos.files()).toEqual([]);
        });

        it('two files', async () => {
            const { client } = await signedInClient();
            const res = await client
                .post(URL)
                .attach('photo', pngBytes(), png)
                .attach('photo', pngBytes(), png);
            expect(res.status).toBe(422);
            expect(await photos.files()).toEqual([]);
        });

        it('an extra text field', async () => {
            const { client } = await signedInClient();
            const res = await client.post(URL).field('note', 'hi').attach('photo', pngBytes(), png);
            expect(res.status).toBe(422);
            expect(await photos.files()).toEqual([]);
        });

        it('a text file named .png that says image/png', async () => {
            const { client, userId } = await signedInClient();
            const res = await client
                .post(URL)
                .attach('photo', Buffer.from('this is not a picture'), png);
            expect(res.status).toBe(422);
            expect(res.body).toEqual({
                message: 'Use a JPG or PNG photo.',
                errors: { photo: 'Use a JPG or PNG photo.' },
            });
            expect(await photoKey(userId)).toBeUndefined();
            expect(await photos.files()).toEqual([]);
        });

        it('a GIF and an empty file', async () => {
            const { client } = await signedInClient();
            await client
                .post(URL)
                .attach('photo', Buffer.from('GIF89a......'), {
                    filename: 'a.gif',
                    contentType: 'image/gif',
                })
                .expect(422);
            await client.post(URL).attach('photo', Buffer.alloc(0), png).expect(422);
        });
    });

    describe('broken multipart is 400 { message }', () => {
        it('a body cut off before the closing boundary', async () => {
            const { client } = await signedInClient();
            const res = await client
                .post(URL)
                .set('Content-Type', 'multipart/form-data; boundary=xyz')
                .send(
                    '--xyz\r\nContent-Disposition: form-data; name="photo"; filename="a.png"\r\nContent-Type: image/png\r\n\r\nabc',
                );
            expect(res.status).toBe(400);
            expect(res.body).toEqual({ message: 'Bad request.' });
            expect(await photos.files()).toEqual([]);
        });

        it('a multipart type with no boundary', async () => {
            const { client } = await signedInClient();
            const res = await client
                .post(URL)
                .set('Content-Type', 'multipart/form-data')
                .send('whatever');
            expect(res.status).toBe(400);
            expect(res.body).toEqual({ message: 'Bad request.' });
        });
    });

    describe('access', () => {
        it('401 with no session, with a photo and without one', async () => {
            const client = plainClient();
            await client.csrf();
            const withFile = await client.post(URL).attach('photo', pngBytes(), png);
            const without = await client.post(URL);
            for (const res of [withFile, without]) {
                expect(res.status).toBe(401);
                expect(res.body).toEqual({ message: 'Sign in required.' });
            }
            expect(await photos.files()).toEqual([]);
        });
    });

    describe('failures', () => {
        it('storage save throws: 500 generic, no detail, photoUrl unchanged', async () => {
            const { client, userId } = await signedInClient();
            await client.post(URL).attach('photo', pngBytes(), png).expect(200);
            const old = await photoKey(userId);
            const failing: PhotoStorage = {
                save: async () => {
                    throw new Error('ENOSPC: no space left on device, open /secret/path/x.png');
                },
                remove: async () => undefined,
            };
            setPhotoStorage(failing);
            const res = await client.post(URL).attach('photo', pngBytes(), png);

            expect(res.status).toBe(500);
            expect(res.body).toEqual({ message: 'Something went wrong.' });
            expect(await photoKey(userId)).toBe(old);
        });

        it('the database write fails: 500 and the new file is removed', async () => {
            const { client, userId } = await signedInClient();
            await client.post(URL).attach('photo', pngBytes(), png).expect(200);
            const old = await photoKey(userId);
            vi.spyOn(usersService, 'setPhotoUrl').mockRejectedValueOnce(new Error('db down'));
            const res = await client.post(URL).attach('photo', jpegBytes(), png);

            expect(res.status).toBe(500);
            expectSafeBody(res.body);
            expect(await photoKey(userId)).toBe(old);
            expect(await photos.files()).toEqual([old]);
        });

        it('the user is gone: 404 and the new file is removed', async () => {
            const { client, userId } = await signedInClient();
            vi.spyOn(usersService, 'setPhotoUrl').mockResolvedValueOnce(undefined);
            const res = await client.post(URL).attach('photo', pngBytes(), png);

            expect(res.status).toBe(404);
            expect(await photos.files()).toEqual([]);
            expect(await photoKey(userId)).toBeUndefined();
        });

        it('removing the old file fails: the new photo is still saved, 200', async () => {
            const { client, userId } = await signedInClient();
            await client.post(URL).attach('photo', pngBytes(), png).expect(200);
            const old = (await photoKey(userId))!;
            const real = (await import('../storage/index.js')).createLocalPhotoStorage(
                photos.dir(),
            );
            setPhotoStorage({
                save: real.save,
                remove: async () => {
                    throw new Error('EBUSY');
                },
            });
            await client.post(URL).attach('photo', jpegBytes(), png).expect(200);

            expect(await photoKey(userId)).not.toBe(old);
        });
    });

    it('no response body names a path, a stack or multer', async () => {
        const { client } = await signedInClient();
        const responses = [
            await client.post(URL).attach('photo', Buffer.from('text'), png),
            await client.post(URL).attach('photo', pngBytes(FIVE_MIB + 1), png),
            await client.post(URL).attach('avatar', pngBytes(), png),
            await client.post(URL).set('Content-Type', 'multipart/form-data').send('x'),
        ];
        for (const res of responses) expectSafeBody(res.body);
    });
});
