import type { NextFunction, Request, Response } from 'express';
import { ForbiddenError, UnauthorizedError } from '../../shared/errors/AppError.js';

// Use after `authenticate`.
export function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
    if (!req.user) throw new UnauthorizedError();
    if (req.user.role !== 'admin') throw new ForbiddenError('Administrators only.');
    next();
}
