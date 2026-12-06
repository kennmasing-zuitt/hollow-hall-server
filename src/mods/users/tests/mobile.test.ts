import { describe, expect, it } from 'vitest';
import { UserModel } from '../db/user.model.js';
import { normalizePhMobile, PhMobile } from '../db/mobile.js';

describe('normalizePhMobile', () => {
    it.each([
        ['0917 555 0142', '+639175550142'],
        ['0917-555-0142', '+639175550142'],
        ['09175550142', '+639175550142'],
        ['+63 917 555 0142', '+639175550142'],
        ['+639175550142', '+639175550142'],
        ['  +63-917-555-0142  ', '+639175550142'],
    ])('turns %s into %s', (input, stored) => {
        expect(normalizePhMobile(input)).toBe(stored);
    });

    it.each([
        ['a landline', '0281234567'],
        ['an 08 number', '08175550142'],
        ['a number that is too short', '+63917555014'],
        ['a number that is too long', '+6391755501420'],
        ['another country', '+14155550142'],
        ['letters', '0917 abc 0142'],
        ['63 without the plus', '639175550142'],
        ['an empty string', ''],
    ])('gives null for %s', (_label, input) => {
        expect(normalizePhMobile(input)).toBeNull();
    });

    it('PhMobile parses to the stored form, and refuses the rest with a message', () => {
        expect(PhMobile.parse(' 0917 555 0142 ')).toBe('+639175550142');
        const bad = PhMobile.safeParse('12345');
        expect(bad.success).toBe(false);
        expect(bad.error?.issues[0]?.message).toMatch(/Philippine mobile number/);
    });
});

describe('users.mobile in the model', () => {
    const base = { firstName: 'Ana', lastName: 'Reyes', passwordHash: 'x' };

    it('stores a normalised number', async () => {
        const user = await UserModel.create({
            ...base,
            email: 'a@example.com',
            mobile: '+639175550142',
        });

        expect(user.mobile).toBe('+639175550142');
    });

    it('rejects a value that is not normalised, so a bypass of the DTO cannot store it', async () => {
        for (const mobile of ['09175550142', '+63 917 555 0142', '+639175', 'abc']) {
            await expect(
                UserModel.create({ ...base, email: `m${mobile.length}@example.com`, mobile }),
            ).rejects.toThrow(/mobile/);
        }
        expect(await UserModel.countDocuments()).toBe(0);
    });

    it('leaves the mobile out when there is none', async () => {
        const user = await UserModel.create({ ...base, email: 'b@example.com' });

        expect(user.mobile).toBeUndefined();
    });
});
