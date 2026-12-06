import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Types } from 'mongoose';
import { afterEach, beforeEach } from 'vitest';
import { UserModel } from '../../users/db/user.model.js';
import { createLocalPhotoStorage, setPhotoStorage } from '../storage/index.js';

export { app, signedInClient } from '../../auth/tests/auth.helpers.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

// Not real pictures: the API checks the first bytes and the size, nothing more. `size` pads the
// file with zeros to that many bytes.
export const pngBytes = (size = 64): Buffer =>
    Buffer.concat([PNG_SIGNATURE, Buffer.alloc(Math.max(0, size - PNG_SIGNATURE.length))]);
export const jpegBytes = (size = 64): Buffer =>
    Buffer.concat([JPEG_SIGNATURE, Buffer.alloc(Math.max(0, size - JPEG_SIGNATURE.length))]);

export const FIVE_MIB = 5 * 1024 * 1024;

// The user as MongoDB holds it (no model, so nothing is hidden or renamed)
export const storedUser = (id: string) =>
    UserModel.collection.findOne({ _id: new Types.ObjectId(id) });

// A fresh temporary photo folder for each test, used through the storage adapter
export function usePhotoDir(): { dir: () => string; files: () => Promise<string[]> } {
    let directory = '';
    beforeEach(async () => {
        directory = await mkdtemp(join(tmpdir(), 'hh-photos-test-'));
        setPhotoStorage(createLocalPhotoStorage(directory));
    });
    afterEach(async () => {
        setPhotoStorage(undefined);
        await rm(directory, { recursive: true, force: true });
    });
    return {
        dir: () => directory,
        files: async () => (await readdir(directory)).sort(),
    };
}
