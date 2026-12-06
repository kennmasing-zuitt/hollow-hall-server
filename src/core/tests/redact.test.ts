import { describe, it, expect } from 'vitest';
import { redact, REDACTED } from '../logging/redact.js';

type Bag = Record<string, unknown>;

describe('redact: keys', () => {
    it('hides sensitive keys in nested objects and arrays', () => {
        const input = {
            user: { password: 'SENTINEL_PW', roles: ['customer'], profile: { x: 1 } },
            list: [{ token: 'SENTINEL_TOKEN', ok: true }, 'plain'],
        };

        const out = redact(input) as Bag;

        expect(out).toEqual({
            user: { password: REDACTED, roles: ['customer'], profile: REDACTED },
            list: [{ token: REDACTED, ok: true }, 'plain'],
        });
    });

    it.each([
        'Set-Cookie',
        'set_cookie',
        'X-CSRF-Token',
        'x_csrf_token',
        'passwordHash',
        'newPassword',
        'Authorization',
        'resetToken',
        'ewalletToken',
        'qrSecret',
        'cardNumber',
        'CVC',
        'email',
        'mobile',
        'firstName',
        'address',
        'smtpPass',
        'pass',
        'resetUrl',
        'headers',
        'body',
        'query',
        'stack',
    ])('hides the key %s', (key) => {
        expect((redact({ [key]: 'SENTINEL' }) as Bag)[key]).toBe(REDACTED);
    });

    it('does not walk a whole-payload key', () => {
        const out = redact({ body: { deep: { deeper: 'SENTINEL' } } });

        expect(JSON.stringify(out)).not.toContain('SENTINEL');
        expect(out).toEqual({ body: REDACTED });
    });

    it('keeps harmless keys', () => {
        const input = { method: 'GET', status: 200, durationMs: 3, route: '/api/v1/x/:id' };

        expect(redact(input)).toEqual(input);
    });
});

describe('redact: shape', () => {
    it('does not change its input', () => {
        const input = { a: { password: 'p', list: [{ token: 't' }] }, when: new Date(0) };
        const before = structuredClone(input);

        redact(input);

        expect(input).toEqual(before);
    });

    it('works on frozen input', () => {
        const input = Object.freeze({
            a: Object.freeze({ password: 'p' }),
            list: Object.freeze([1]),
        });

        expect(redact(input)).toEqual({ a: { password: REDACTED }, list: [1] });
    });

    it('marks a cycle and keeps a shared (not circular) object', () => {
        const shared = { n: 1 };
        const loop: Bag = { name: 'loop', shared, again: shared };
        loop.self = loop;

        const out = redact(loop) as Bag;

        expect(out.self).toBe('[Circular]');
        expect(out.shared).toEqual({ n: 1 });
        expect(out.again).toEqual({ n: 1 });
    });

    it('cuts a deep object', () => {
        let deep: Bag = { leaf: 'SENTINEL_DEEP' };
        for (let i = 0; i < 10; i++) deep = { next: deep };

        const text = JSON.stringify(redact(deep));

        expect(text).toContain('[Truncated]');
        expect(text).not.toContain('SENTINEL_DEEP');
    });

    it('caps a long array and says how many were left out', () => {
        const out = redact(Array.from({ length: 200 }, (_, i) => i)) as unknown[];

        expect(out).toHaveLength(51);
        expect(out.at(-1)).toBe('[+150 more]');
    });

    it('cuts a long string', () => {
        const out = redact('x'.repeat(5000)) as string;

        expect(out.length).toBeLessThan(2100);
        expect(out).toContain('[+3000 chars]');
    });

    it('turns an Error into its safe shape without the message', () => {
        const out = redact({ error: new Error('SENTINEL_MESSAGE') }) as { error: Bag };

        expect(out.error.name).toBe('Error');
        expect(JSON.stringify(out)).not.toContain('SENTINEL_MESSAGE');
    });

    it('handles dates, maps, sets, binary, bigint and functions', () => {
        const out = redact({
            when: new Date(0),
            bad: new Date('nope'),
            map: new Map<string, unknown>([
                ['password', 'SENTINEL'],
                ['ok', 1],
            ]),
            set: new Set([1, 2]),
            bin: Buffer.from('SENTINEL_BIN'),
            big: 10n,
            fn: () => 'SENTINEL_FN',
        }) as Bag;

        expect(out).toEqual({
            when: '1970-01-01T00:00:00.000Z',
            bad: '[Invalid Date]',
            map: { password: REDACTED, ok: 1 },
            set: [1, 2],
            bin: '[Binary]',
            big: '10',
        });
    });

    it('does not let a __proto__ key change the prototype', () => {
        const input = JSON.parse('{"__proto__": {"polluted": 1}, "a": 1}') as unknown;

        const out = redact(input) as Bag;

        expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
        expect(({} as Bag).polluted).toBeUndefined();
    });
});

describe('redact: text', () => {
    it('removes secrets from strings under harmless keys', () => {
        const out = redact({
            a: 'mail sentinel.person@example.com now',
            b: 'Authorization: Bearer abc.def-123',
            c: 'key sk_test_SENTINEL123 used',
            d: 'connect mongodb+srv://admin:SENTINEL_DBPW@cluster0.example.net/db',
            e: 'qr HHB1:HHB-2612060001.ab12cd end',
            f: 'cookie hh.sid=s%3ASENTINEL_SID.sig; Path=/',
        }) as Record<string, string>;
        const text = JSON.stringify(out);

        for (const leak of [
            'sentinel.person',
            'abc.def-123',
            'SENTINEL123',
            'SENTINEL_DBPW',
            'ab12cd',
            'SENTINEL_SID',
        ]) {
            expect(text).not.toContain(leak);
        }
        expect(out.d).toContain('mongodb+srv://');
        expect(out.f).toContain('hh.sid=[REDACTED]');
    });
});
