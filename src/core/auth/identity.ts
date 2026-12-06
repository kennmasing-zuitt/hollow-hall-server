import type { Request } from 'express';
import { NotFoundError, UnauthorizedError } from '../../shared/errors/AppError.js';

export interface Identity {
    id: string;
    role: 'customer' | 'admin';
}

// The signed-in user of this request (set by `authenticate`).
export function currentUser(req: Request): Identity {
    if (!req.user) throw new UnauthorizedError();
    return req.user;
}

// A customer reads or changes only their own profile, holds, bookings and enquiries. Someone
// else's resource is 404, the same as a missing one, so ids cannot be probed (as the client
// mocks do). Admin routes do not use this: they have their own routes behind `requireAdmin`.
export function assertOwner(req: Request, ownerId: unknown): Identity {
    const user = currentUser(req);
    if (String(ownerId) !== user.id) throw new NotFoundError();
    return user;
}
