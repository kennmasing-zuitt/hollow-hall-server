import type { Request, Response } from 'express';
import { SESSION_COOKIE_NAME, sessionCookieFlags } from '../../../../../core/config/session.js';
import { authService } from '../../../service/index.js';

// Works for a signed-in and an anonymous session. Afterwards the client calls GET /auth/csrf
// again, which makes a new anonymous session.
export const signOut = async (req: Request, res: Response): Promise<void> => {
    await authService.endSession(req);
    res.clearCookie(SESSION_COOKIE_NAME, sessionCookieFlags());
    res.json({ ok: true });
};
