import { Writable } from 'node:stream';
import { describe, it, expect } from 'vitest';
import { createAppLogger } from '../logging/formats.js';
import { expectNoSentinels } from '../../tests/logCapture.js';

// One value for each kind of secret or personal data that must never be written
const SENTINELS = {
    password: 'SENTINEL_PASSWORD_x1',
    passwordHash: 'SENTINEL_HASH_x2',
    cookie: 'SENTINEL_COOKIE_x3',
    setCookie: 'SENTINEL_SETCOOKIE_x4',
    csrf: 'SENTINEL_CSRF_x5',
    authorization: 'SENTINEL_AUTH_x6',
    cardNumber: '4242424242424242',
    cvc: 'SENTINEL_CVC_x7',
    ewalletToken: 'SENTINEL_EWALLET_x8',
    providerKey: 'sk_test_SENTINEL_KEY_x9',
    resetToken: 'SENTINEL_RESET_x10',
    qr: 'HHB1:HHB-2612060001.SENTQR',
    email: 'sentinel.x11@example.com',
    mobile: '+639171110011',
    enquiryText: 'SENTINEL_ENQUIRY_x12',
    profileName: 'SENTINEL_PROFILE_x13',
    errorMessage: 'SENTINEL_ERRMSG_x14',
};

function leakyMeta(): Record<string, unknown> {
    const s = SENTINELS;
    return {
        method: 'POST',
        route: '/api/v1/example',
        password: s.password,
        user: { passwordHash: s.passwordHash, roles: ['customer'], mobile: s.mobile },
        cookie: s.cookie,
        'set-cookie': [s.setCookie],
        'X-CSRF-Token': s.csrf,
        authorization: `Bearer ${s.authorization}`,
        payment: { cardNumber: s.cardNumber, cvc: s.cvc, ewalletToken: s.ewalletToken },
        providerKey: s.providerKey,
        resetToken: s.resetToken,
        booking: { qr: s.qr },
        owner: s.email,
        enquiry: { subject: 'hi', message: s.enquiryText },
        profile: { firstName: s.profileName },
        error: new Error(s.errorMessage),
        note: `contact ${s.email} with ${s.qr} and ${s.providerKey}`,
    };
}

async function formatted(production: boolean): Promise<string> {
    let out = '';
    const stream = new Writable({
        write(chunk: Buffer | string, _enc, done) {
            out += String(chunk);
            done();
        },
    });
    const log = createAppLogger({ production, level: 'debug', stream });
    log.error(`failed for ${SENTINELS.email}`, leakyMeta());
    log.close();
    await new Promise((resolve) => setImmediate(resolve));
    return out;
}

describe.each([
    ['development', false],
    ['production', true],
])('formatted %s log output', (_name, production) => {
    it('holds none of the sentinels and shows the redaction marker', async () => {
        const text = await formatted(production);

        expectNoSentinels(text, Object.values(SENTINELS));
        expect(text).toContain('[REDACTED]');
        expect(text).toContain('"method":"POST"');
        expect(text).toContain('/api/v1/example');
        expect(text).toContain('"customer"');
    });
});

describe('production output', () => {
    it('is one JSON object per line with level, message and timestamp', async () => {
        const text = await formatted(true);

        const lines = text.trim().split('\n');
        expect(lines).toHaveLength(1);
        const entry = JSON.parse(lines[0] as string) as Record<string, unknown>;
        expect(entry).toMatchObject({ level: 'error', password: '[REDACTED]' });
        expect(typeof entry.timestamp).toBe('string');
        expect(entry.message).toBe('failed for [REDACTED]');
        expect(entry.error).toMatchObject({ name: 'Error' });
    });
});

describe('development output', () => {
    it('has no stack line and no raw error text', async () => {
        const text = await formatted(false);

        expect(text.trim().split('\n')).toHaveLength(1);
        expect(text).not.toMatch(/\n\s+at /);
    });
});
