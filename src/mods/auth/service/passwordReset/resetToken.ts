import { createHash, randomBytes } from 'node:crypto';

// 32 random bytes as base64url: 43 characters, no padding. Only the SHA-256 is stored.
export const RESET_LINK_MINUTES = 30;

export const newResetToken = (): string => randomBytes(32).toString('base64url');

export const hashResetToken = (token: string): string =>
    createHash('sha256').update(token).digest('hex');
