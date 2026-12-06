import type { Request, Response } from 'express';
import { issueCsrfToken } from '../../../../../core/middleware/csrf.js';

// Anonymous visitors get a session here; the client keeps the cookie and sends the token as
// X-CSRF-Token on every write.
export const csrf = (req: Request, res: Response): void => {
    res.set('Cache-Control', 'no-store');
    res.json({ token: issueCsrfToken(req) });
};
