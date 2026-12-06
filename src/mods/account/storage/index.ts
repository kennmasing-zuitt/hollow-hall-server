import { env } from '../../../core/config/env.js';
import { createLocalPhotoStorage } from './localPhotoStorage.js';
import type { PhotoStorage } from './photoStorage.types.js';

let storage: PhotoStorage | undefined;

// The storage in use: local disk in `PHOTO_DIR`, made on first use.
export const getPhotoStorage = (): PhotoStorage => {
    storage ??= createLocalPhotoStorage(env.PHOTO_DIR);
    return storage;
};

// For tests: a storage of their own (a temp folder, or one that fails). Undefined goes back to the
// default.
export const setPhotoStorage = (next: PhotoStorage | undefined): void => {
    storage = next;
};

export { createLocalPhotoStorage } from './localPhotoStorage.js';
export { PHOTO_KEY } from './photoStorage.types.js';
export type { PhotoExtension, PhotoStorage } from './photoStorage.types.js';
