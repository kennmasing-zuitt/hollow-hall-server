import { z } from 'zod';

// A Philippine mobile number is stored as +639XXXXXXXXX (ERD v7, `users.mobile`).
export const PH_MOBILE_STORED = /^\+639\d{9}$/;

// Accepts 09XXXXXXXXX and +639XXXXXXXXX, with spaces or dashes between the digits. Anything else
// (a landline, another country, letters) is null: the caller says no, it never guesses.
export function normalizePhMobile(input: string): string | null {
    const compact = input.trim().replace(/[\s-]/g, '');
    const normalized = /^09\d{9}$/.test(compact) ? `+63${compact.slice(1)}` : compact;
    return PH_MOBILE_STORED.test(normalized) ? normalized : null;
}

// Zod rule for request fields: the parsed value is the stored form.
export const PhMobile = z
    .string()
    .trim()
    .transform((value, ctx) => {
        const mobile = normalizePhMobile(value);
        if (mobile === null) {
            ctx.addIssue({
                code: 'custom',
                message: 'Enter a Philippine mobile number, for example 0917 555 0142.',
            });
            return z.NEVER;
        }
        return mobile;
    });
