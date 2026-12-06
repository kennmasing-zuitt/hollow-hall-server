import { describe, expect, it } from 'vitest';
import { UserModel } from '../db/user.model.js';
import { usersService } from '../service/index.js';
import { usersRepository } from '../db/repository/index.js';

const data = {
    firstName: 'Ana',
    lastName: 'Reyes',
    email: 'ana.reyes@example.com',
    passwordHash: '$2b$10$hashhashhashhashhashhashhashhashhashhashhashhashhash',
};
const raw = (id: unknown) => UserModel.collection.findOne({ _id: id as never });
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('User model (collection users)', () => {
    it('writes to `users` and stores no `name`', async () => {
        const user = await UserModel.create(data);

        expect(UserModel.collection.collectionName).toBe('users');
        const doc = await raw(user._id);
        expect(doc).toMatchObject({ firstName: 'Ana', lastName: 'Reyes' });
        expect(doc).not.toHaveProperty('name');
        expect(doc).not.toHaveProperty('password');
    });

    it('does not select passwordHash by default, and toJSON drops it', async () => {
        const created = await UserModel.create(data);

        const found = await UserModel.findById(created._id);
        const withHash = await UserModel.findById(created._id).select('+passwordHash');

        expect(found?.passwordHash).toBeUndefined();
        expect(withHash?.passwordHash).toBe(data.passwordHash);
        expect(JSON.stringify(created.toJSON())).not.toMatch(/passwordHash|hash/);
        expect(created.toJSON()).toHaveProperty('id');
    });

    it('defaults the role to customer and refuses another value', async () => {
        const user = await UserModel.create(data);
        expect(user.role).toBe('customer');

        await expect(
            UserModel.create({ ...data, email: 'b@example.com', role: 'superuser' as 'admin' }),
        ).rejects.toThrow(/role/);
    });

    it('sets createdAt once and moves updatedAt on every write', async () => {
        const user = await UserModel.create(data);
        const id = String(user._id);
        const before = (await usersService.findById(id))!;
        await wait(15);

        const after = (await usersService.setRole(id, 'admin'))!;

        expect(after.role).toBe('admin');
        expect(after.createdAt.getTime()).toBe(before.createdAt.getTime());
        expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
    });

    it('keeps the email read-only: an update leaves it as it was', async () => {
        const user = await UserModel.create(data);

        await UserModel.updateOne({ _id: user._id }, { email: 'other@example.com' });
        const doc = await UserModel.findById(user._id);
        doc!.set('email', 'third@example.com');
        await doc!.save();

        expect((await raw(user._id))!['email']).toBe(data.email);
    });

    it('lowercases and trims the email', async () => {
        const user = await UserModel.create({ ...data, email: '  Ana.Reyes@Example.COM ' });

        expect(user.email).toBe('ana.reyes@example.com');
    });

    it('rejects an email over 254 characters, and a name over 50 or empty', async () => {
        const email = `${'a'.repeat(243)}@example.com`; // 255
        await expect(UserModel.create({ ...data, email })).rejects.toThrow(/email/);
        await expect(UserModel.create({ ...data, lastName: 'R'.repeat(51) })).rejects.toThrow(
            /lastName/,
        );
        await expect(UserModel.create({ ...data, firstName: '   ' })).rejects.toThrow(/firstName/);
        await expect(UserModel.create({ ...data, lastName: undefined })).rejects.toThrow(
            /lastName/,
        );
    });

    it('stores the city in address.city', async () => {
        const user = await UserModel.create({ ...data, address: { city: ' Makati ' } });

        expect((await raw(user._id))!['address']).toEqual({ city: 'Makati' });
    });

    it('has a unique email index on users (E11000 for a second user)', async () => {
        await UserModel.create(data);

        await expect(UserModel.create(data)).rejects.toMatchObject({ code: 11000 });
    });
});

describe('users repository and service', () => {
    it('create returns the user without the hash; reads never have it', async () => {
        const created = await usersService.create(data);
        const byId = await usersService.findById(String(created._id));
        const byEmail = await usersService.findByEmail('ANA.REYES@example.com ');

        for (const user of [created, byId, byEmail]) {
            expect(user).not.toHaveProperty('passwordHash');
            expect(user).toMatchObject({ firstName: 'Ana', email: data.email });
        }
    });

    it('existsByEmail says yes or no, in any case', async () => {
        await usersService.create(data);

        expect(await usersService.existsByEmail('ANA.REYES@example.com')).toBe(true);
        expect(await usersService.existsByEmail('nobody@example.com')).toBe(false);
    });

    it('findById is null for an id that is not valid or not there; setRole is null too', async () => {
        expect(await usersService.findById('nope')).toBeNull();
        expect(await usersService.findById('64b7f0c2a1b2c3d4e5f60718')).toBeNull();
        expect(await usersService.setRole('64b7f0c2a1b2c3d4e5f60718', 'admin')).toBeNull();
    });

    it('fullName joins first and last name', () => {
        expect(usersService.fullName({ firstName: 'Ana', lastName: 'de la Cruz' })).toBe(
            'Ana de la Cruz',
        );
    });

    it('takes part in a transaction: a rolled-back create leaves no user', async () => {
        const { withTransaction } = await import('../../../core/db/withTransaction.js');

        await expect(
            withTransaction(async (session) => {
                await usersRepository.create(data, session);
                expect(await usersRepository.existsByEmail(data.email, session)).toBe(true);
                throw new Error('rollback');
            }),
        ).rejects.toThrow('rollback');

        expect(await usersService.existsByEmail(data.email)).toBe(false);
    });
});
