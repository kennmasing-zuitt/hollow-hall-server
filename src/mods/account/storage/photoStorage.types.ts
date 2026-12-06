// Where profile photos live. The local-disk adapter is the only one for now.
// TODO(EBS-57): a cloud adapter (and a way to serve the photo) comes later; callers use only this
// interface, so nothing else changes.
export type PhotoExtension = 'jpg' | 'png';

export interface PhotoStorage {
    // Stores the bytes under a new random key and returns the key.
    save(bytes: Buffer, extension: PhotoExtension): Promise<string>;
    // Removes the file. A key that is well formed but has no file is a no-op; a malformed key
    // rejects, so a key can never point outside the storage folder.
    remove(key: string): Promise<void>;
}

// `<32 hex>.<jpg|png>`: the only shape the storage makes or accepts as a key.
export const PHOTO_KEY = /^[a-f0-9]{32}\.(jpg|png)$/;
