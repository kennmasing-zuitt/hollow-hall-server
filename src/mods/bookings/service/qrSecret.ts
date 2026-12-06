import { randomInt } from 'node:crypto';

// Crockford base32 without 0, O, 1, I, L and U: nothing a person misreads from a ticket
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const LENGTH = 6;

// The private code behind a ticket QR. `crypto.randomInt` is uniform (no modulo bias). Made once,
// when the booking is confirmed (convertHold); nothing else calls it.
export function makeQrSecret(): string {
    let code = '';
    for (let i = 0; i < LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
    return code;
}
