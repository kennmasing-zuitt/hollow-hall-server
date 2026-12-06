import { describe, it, expect } from 'vitest';
import { AppError, ValidationError } from '../../shared/errors/AppError.js';
import { safeError } from '../logging/safeError.js';

describe('safeError', () => {
    it('keeps no message text anywhere', () => {
        const err = new Error('SENTINEL_MSG mongodb://user:SENTINEL_PW@host');
        err.stack = `Error: SENTINEL_MSG\n    at SENTINEL_FN (/app/src/a.ts:10:5)\n${err.stack ?? ''}`;

        const text = JSON.stringify(safeError(err));

        expect(text).not.toContain('SENTINEL');
        expect(text).toContain('"name":"Error"');
    });

    it('does not read frames out of a multi-line message', () => {
        const err = new Error('first\n    at SENTINEL_SECRET:1:1');

        expect(JSON.stringify(safeError(err))).not.toContain('SENTINEL_SECRET');
    });

    it('lists file:line frames only, at most 10', () => {
        function deep(n: number): never {
            if (n === 0) throw new Error('x');
            return deep(n - 1);
        }
        let err: unknown;
        try {
            deep(30);
        } catch (e) {
            err = e;
        }

        const { frames } = safeError(err);

        expect(frames).toHaveLength(10);
        expect(frames?.every((f) => /:\d+$/.test(f) && !f.includes(' '))).toBe(true);
    });

    it('keeps the stable code and status of an AppError', () => {
        expect(safeError(new AppError(409, 'CONFLICT', 'SENTINEL'))).toMatchObject({
            name: 'Error',
            code: 'CONFLICT',
            status: 409,
        });
        expect(safeError(new ValidationError({ email: 'SENTINEL' }))).toMatchObject({
            code: 'VALIDATION_ERROR',
            status: 422,
        });
    });

    it('keeps a system or database code, and drops one that is not an identifier', () => {
        const sys = Object.assign(new Error('listen'), { code: 'EADDRINUSE' });
        const db = Object.assign(new Error('dup'), { code: 11000 });
        const odd = Object.assign(new Error('x'), { code: 'SENTINEL value with spaces' });

        expect(safeError(sys).code).toBe('EADDRINUSE');
        expect(safeError(db).code).toBe(11000);
        expect(safeError(odd).code).toBeUndefined();
    });

    it('handles a thrown string, object, null and undefined', () => {
        expect(safeError('SENTINEL')).toEqual({ name: 'NonError', type: 'string' });
        expect(safeError({ message: 'SENTINEL', code: 11000 })).toEqual({
            name: 'NonError',
            type: 'object',
        });
        expect(safeError(null)).toEqual({ name: 'NonError', type: 'null' });
        expect(safeError(undefined)).toEqual({ name: 'NonError', type: 'undefined' });
    });

    it('ignores an error name that is not an identifier', () => {
        const err = new Error('x');
        err.name = 'SENTINEL name\nwith line break';

        expect(safeError(err).name).toBe('Error');
    });
});
