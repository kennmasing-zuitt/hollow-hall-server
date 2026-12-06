import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createLocalPhotoStorage, PHOTO_KEY } from '../storage/index.js';
import { detectImageType } from '../service/photo/detectImageType.js';
import { jpegBytes, pngBytes } from './account.helpers.js';

let root = '';
beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'hh-storage-test-'));
});
afterEach(async () => {
    await rm(root, { recursive: true, force: true });
});

describe('local photo storage', () => {
    it('saves under a random key and removes it again', async () => {
        const storage = createLocalPhotoStorage(join(root, 'photos'));
        const bytes = pngBytes(500);
        const key = await storage.save(bytes, 'png');

        expect(key).toMatch(PHOTO_KEY);
        expect(await readFile(join(root, 'photos', key))).toEqual(bytes);
        await storage.remove(key);
        expect(await readdir(join(root, 'photos'))).toEqual([]);
    });

    it('makes a different key every time', async () => {
        const storage = createLocalPhotoStorage(root);
        const keys = await Promise.all([1, 2, 3, 4].map(() => storage.save(pngBytes(), 'png')));
        expect(new Set(keys).size).toBe(4);
    });

    it('leaves no temporary file behind (written aside, then renamed)', async () => {
        const storage = createLocalPhotoStorage(root);
        const key = await storage.save(jpegBytes(), 'jpg');
        expect(await readdir(root)).toEqual([key]);
    });

    it('removes its temporary file when the write fails', async () => {
        // a file where the folder should be makes mkdir/write fail
        const blocker = join(root, 'blocked');
        await writeFile(blocker, 'x');
        const storage = createLocalPhotoStorage(blocker);
        await expect(storage.save(pngBytes(), 'png')).rejects.toThrow();
        expect(await readdir(root)).toEqual(['blocked']);
    });

    it('rejects a key that could leave the folder', async () => {
        const storage = createLocalPhotoStorage(join(root, 'photos'));
        await mkdir(join(root, 'photos'));
        await writeFile(join(root, 'x'), 'keep me');
        for (const key of ['../x', '..', '/etc/passwd', 'a.png', `${'a'.repeat(32)}.gif`, '']) {
            await expect(storage.remove(key)).rejects.toThrow('Invalid photo key.');
        }
        expect(await readFile(join(root, 'x'), 'utf8')).toBe('keep me');
    });

    it('a well-formed key with no file is a no-op', async () => {
        const storage = createLocalPhotoStorage(root);
        await expect(storage.remove(`${'a'.repeat(32)}.png`)).resolves.toBeUndefined();
    });
});

describe('detectImageType', () => {
    it('reads the signature', () => {
        expect(detectImageType(pngBytes())).toBe('png');
        expect(detectImageType(jpegBytes())).toBe('jpg');
        expect(detectImageType(Buffer.from('GIF89a'))).toBeNull();
        expect(detectImageType(Buffer.from([0xff, 0xd8]))).toBeNull();
        expect(detectImageType(Buffer.alloc(0))).toBeNull();
    });
});
