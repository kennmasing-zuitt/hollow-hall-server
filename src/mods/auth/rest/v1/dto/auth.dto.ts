import { z } from 'zod';

const Name = z.string().trim().min(1).max(50);
export const Email = z.string().trim().toLowerCase().max(254).pipe(z.email());
// bcrypt reads at most 72 bytes, so the limit counts UTF-8 bytes (not characters) and nothing is
// cut silently.
export const Password = z.string().refine(
    (value) => {
        const bytes = Buffer.byteLength(value, 'utf8');
        return bytes >= 8 && bytes <= 72;
    },
    { message: 'Password must be 8 to 72 bytes long.' },
);
const CurrentPassword = z.string().min(1);

// Unknown keys (`role`, `name`) are dropped by Zod, so public input never sets a role.
export const RegisterInput = z.object({
    firstName: Name,
    lastName: Name,
    email: Email,
    password: Password,
});

export const LookupInput = z.object({ email: Email });

// No byte rule on the password: an account made under an older rule must still be checked.
export const SignInInput = z.object({
    email: Email,
    password: CurrentPassword,
});

// The email never changes after sign-up, so it is not part of a profile update.
export const UpdateUserInput = RegisterInput.pick({ firstName: true, lastName: true }).partial();

export const ChangePasswordInput = z
    .object({
        currentPassword: CurrentPassword,
        newPassword: Password,
    })
    .refine((d) => d.currentPassword !== d.newPassword, {
        message: 'New password must differ from the current one',
        path: ['newPassword'],
    });

export type RegisterInput = z.infer<typeof RegisterInput>;
export type LookupInput = z.infer<typeof LookupInput>;
export type SignInInput = z.infer<typeof SignInInput>;
