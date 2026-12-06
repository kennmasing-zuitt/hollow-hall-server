import { z } from 'zod';
import { PhMobile } from '../../../../users/db/mobile.js';

const NAME_MAX = 50;
const CITY_MAX = 60;
const TOO_LONG = (max: number): string => `Use ${max} characters or fewer.`;

// Required on every update, trimmed, 1 to 50 characters (the rule of register). The messages are
// the ones the client's own form shows.
const ProfileName = (label: 'first' | 'last') =>
    z
        .string(`Enter your ${label} name.`)
        .trim()
        .min(1, `Enter your ${label} name.`)
        .max(NAME_MAX, TOO_LONG(NAME_MAX));

// A blank means "clear it"; anything else must pass PhMobile (09... or +639..., stored as +639...).
const Mobile = z.string('Enter a mobile number as text.').transform((value, ctx) => {
    if (value.trim() === '') return null;
    const parsed = PhMobile.safeParse(value);
    if (parsed.success) return parsed.data;
    for (const issue of parsed.error.issues)
        ctx.addIssue({ code: 'custom', message: issue.message });
    return z.NEVER;
});

const City = z
    .string('Enter a city as text.')
    .trim()
    .max(CITY_MAX, TOO_LONG(CITY_MAX))
    .transform((value) => (value === '' ? null : value));

// Keys that name something a profile update must never change.
const FORBIDDEN_KEYS = new Set([
    'email',
    'role',
    'password',
    'passwordHash',
    'id',
    '_id',
    'name',
    'memberSince',
    'createdAt',
    'updatedAt',
    'photoUrl',
    'address',
    'userId',
]);
const EDITABLE_KEYS = new Set(['firstName', 'lastName', 'mobile', 'city']);

// The client always sends all four keys (blanks as ""). Omitted mobile or city stay as they are.
// Any other key is a 422 with that key in `errors`, so an overposted request writes nothing.
export const UpdateProfileInput = z
    .looseObject({
        firstName: ProfileName('first'),
        lastName: ProfileName('last'),
        mobile: Mobile.optional(),
        city: City.optional(),
    })
    .check((ctx) => {
        for (const key of Object.keys(ctx.value)) {
            if (EDITABLE_KEYS.has(key)) continue;
            ctx.issues.push({
                code: 'custom',
                input: ctx.value,
                path: [key],
                message: FORBIDDEN_KEYS.has(key)
                    ? 'This field cannot be changed.'
                    : 'Unknown field.',
            });
        }
    });

export type UpdateProfileInput = {
    firstName: string;
    lastName: string;
    mobile?: string | null;
    city?: string | null;
};
