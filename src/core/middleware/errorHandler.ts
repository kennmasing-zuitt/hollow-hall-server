import type { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { AppError, CodedConflictError, NotReadyError } from '../../shared/errors/AppError.js';
import { logger } from '../logger.js';
import { safeError } from '../logging/safeError.js';
import { routeTemplate } from './requestLogger.js';

const MONGO_DUPLICATE_KEY = 11000;

// body-parser and other http-errors packages set `status` and `expose` on their errors.
function exposedHttpStatus(err: unknown): number | null {
    if (typeof err !== 'object' || err === null) return null;
    const { status, expose } = err as { status?: unknown; expose?: unknown };
    if (expose !== true || typeof status !== 'number') return null;
    return status >= 400 && status < 500 ? status : null;
}

// One error shape for the client: { message } and, for field problems, { errors }.
// Stack traces, database errors and internal messages stay in the log.
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
    if (err instanceof AppError) {
        res.status(err.status).json({
            message: err.message,
            ...(err.errors ? { errors: err.errors } : {}),
            ...(err instanceof NotReadyError ? { problems: err.problems } : {}),
            ...(err instanceof CodedConflictError ? { code: err.clientCode } : {}),
        });
        return;
    }

    if (err instanceof mongoose.Error.CastError) {
        res.status(400).json({ message: 'Invalid ID.' });
        return;
    }

    if ((err as { code?: unknown } | null)?.code === MONGO_DUPLICATE_KEY) {
        res.status(409).json({ message: 'Conflict.' });
        return;
    }

    if (err instanceof SyntaxError && exposedHttpStatus(err) === 400) {
        res.status(400).json({ message: 'Invalid JSON body.' });
        return;
    }

    const status = exposedHttpStatus(err);
    if (status !== null) {
        const message = status === 413 ? 'Request body too large.' : 'Bad request.';
        res.status(status).json({ message });
        return;
    }

    // Name, code and file:line frames only: the message can hold database or user data.
    logger.error('Unhandled Error', {
        error: safeError(err),
        method: req.method,
        route: routeTemplate(req),
    });
    res.status(500).json({ message: 'Something went wrong.' });
}
