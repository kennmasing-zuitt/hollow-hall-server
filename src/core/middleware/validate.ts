import type { Request, Response, NextFunction } from 'express';
import type { ZodError, ZodType } from 'zod';
import { ValidationError } from '../../shared/errors/AppError.js';

// First message per field. Nested paths join with "."; an error on the whole input uses "_".
export function fieldErrors(error: ZodError): Record<string, string> {
    const errors: Record<string, string> = {};
    for (const issue of error.issues) {
        const key = issue.path.length > 0 ? issue.path.map(String).join('.') : '_';
        if (!(key in errors)) errors[key] = issue.message;
    }
    return errors;
}

// Express 5 makes req.query read-only, so each source has its own field for the parsed value.
export const validate =
    (schema: ZodType, source: 'body' | 'params' | 'query' = 'body') =>
    (req: Request, _res: Response, next: NextFunction): void => {
        const result = schema.safeParse(req[source]);
        if (!result.success) throw new ValidationError(fieldErrors(result.error));
        if (source === 'body') req.validatedData = result.data;
        else if (source === 'params') req.validatedParams = result.data;
        else req.validatedQuery = result.data;
        next();
    };
