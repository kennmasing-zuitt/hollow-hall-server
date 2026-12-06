import type { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors/AppError.js';
import { usersService } from '../../mods/users/service/index.js';
import { RoleKey } from '../../mods/users/db/users.enum.js';

const destroy = (req: Request): Promise<void> =>
    new Promise((resolve) => req.session.destroy(() => resolve()));

// Signed-in routes. The session holds only the user id: the role is read from the database on
// every request, so a changed role or a deleted user takes effect at once.
export async function authenticate(
    req: Request,
    _res: Response,
    next: NextFunction,
): Promise<void> {
    const userId = req.session?.userId;
    if (!userId) throw new UnauthorizedError();

    const user = await usersService.findById(userId);
    if (!user) {
        await destroy(req);
        throw new UnauthorizedError();
    }
    const isAdmin = user.roles.some((role) => role.key === RoleKey.appAdmin);
    req.user = { id: String(user._id), role: isAdmin ? 'admin' : 'customer' };
    next();
}
