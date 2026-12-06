import { randomBytes } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { PHOTO_KEY, type PhotoExtension, type PhotoStorage } from './photoStorage.types.js';

// Photos as files in one folder. A file is written under a temporary name and renamed, so a reader
// or a crash never sees half a photo. The client's file name never reaches the disk.
export function createLocalPhotoStorage(directory: string): PhotoStorage {
    const root = resolve(directory);
    return {
        async save(bytes: Buffer, extension: PhotoExtension): Promise<string> {
            await mkdir(root, { recursive: true });
            const key = `${randomBytes(16).toString('hex')}.${extension}`;
            const temporary = join(root, `${key}.${randomBytes(4).toString('hex')}.tmp`);
            try {
                await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
                await rename(temporary, join(root, key));
            } catch (err) {
                await rm(temporary, { force: true });
                throw err;
            }
            return key;
        },

        async remove(key: string): Promise<void> {
            if (!PHOTO_KEY.test(key)) throw new Error('Invalid photo key.');
            await rm(join(root, key), { force: true });
        },
    };
}
