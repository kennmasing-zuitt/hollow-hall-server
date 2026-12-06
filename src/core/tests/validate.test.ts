import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { fieldErrors } from '../middleware/validate.js';

const errorsOf = (schema: z.ZodType, input: unknown): Record<string, string> => {
    const result = schema.safeParse(input);
    if (result.success) throw new Error('expected the input to fail');
    return fieldErrors(result.error);
};

describe('fieldErrors', () => {
    it('joins a nested path with dots', () => {
        const schema = z.object({
            venue: z.object({ city: z.string().min(1, 'City is required.') }),
        });

        expect(errorsOf(schema, { venue: { city: '' } })).toEqual({
            'venue.city': 'City is required.',
        });
    });

    it('uses "_" for an error on the whole input', () => {
        const schema = z.object({ a: z.string().optional() }).refine(() => false, 'Nope.');

        expect(errorsOf(schema, {})).toEqual({ _: 'Nope.' });
    });

    it('keeps the first message per field', () => {
        const schema = z.object({
            password: z.string().min(8, 'Too short.').regex(/\d/, 'Needs a digit.'),
        });

        expect(errorsOf(schema, { password: 'abc' })).toEqual({ password: 'Too short.' });
    });

    it('maps array indexes into the key', () => {
        const schema = z.object({
            tiers: z.array(z.object({ name: z.string().min(1, 'Required.') })),
        });

        expect(errorsOf(schema, { tiers: [{ name: 'ok' }, { name: '' }] })).toEqual({
            'tiers.1.name': 'Required.',
        });
    });
});
