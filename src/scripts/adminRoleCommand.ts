import { logger } from '../core/logger.js';
import { usersService } from '../mods/users/service/index.js';

// How an administrator is made. No HTTP route can grant admin: a person registers normally, then
// an operator with access to the database runs `npm run admin:grant -- --email <email>` (or
// `--revoke` to make the user a customer again). The role is read from the database on every
// request, so the change takes effect at once, in sessions that are already open.

export type AdminRoleArgs =
    { ok: true; email: string; role: 'admin' | 'customer' } | { ok: false; message: string };

export function parseAdminRoleArgs(argv: string[]): AdminRoleArgs {
    const index = argv.indexOf('--email');
    const email = index >= 0 ? argv[index + 1]?.trim().toLowerCase() : undefined;
    if (!email || email.startsWith('--')) {
        return {
            ok: false,
            message: 'Missing --email. Usage: npm run admin:grant -- --email <email> [--revoke]',
        };
    }
    return { ok: true, email, role: argv.includes('--revoke') ? 'customer' : 'admin' };
}

export interface AdminRoleResult {
    ok: boolean;
    message: string;
}

// The text and the log never hold the email: only the user id.
export async function changeRole(
    args: Extract<AdminRoleArgs, { ok: true }>,
): Promise<AdminRoleResult> {
    const user = await usersService.findByEmail(args.email);
    if (!user) return { ok: false, message: 'No user has that email. Nothing changed.' };

    const updated = await usersService.setRole(String(user._id), args.role);
    if (!updated) return { ok: false, message: 'The user disappeared. Nothing changed.' };

    logger.info('User role changed', { userId: String(user._id), role: args.role });
    return { ok: true, message: `User ${String(user._id)} is now ${args.role}.` };
}
