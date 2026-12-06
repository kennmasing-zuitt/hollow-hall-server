import type { PhotoExtension } from '../../storage/index.js';

const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const startsWith = (bytes: Buffer, signature: number[]): boolean =>
    bytes.length >= signature.length && signature.every((byte, i) => bytes[i] === byte);

// The type from the first bytes (the signature), never from the file name or the declared MIME
// type: the client controls both. Null: not a JPG or PNG.
export const detectImageType = (bytes: Buffer): PhotoExtension | null => {
    if (startsWith(bytes, JPEG)) return 'jpg';
    if (startsWith(bytes, PNG)) return 'png';
    return null;
};
