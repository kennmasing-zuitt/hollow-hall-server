import type { Request } from 'express';
import { newCsrfToken } from '../../../../core/middleware/csrf.js';

// Call after a successful sign-in or registration. Gives the browser a new session id (the old
// session document is removed, so a session id planted before sign-in is worthless), stores the
// user and a new CSRF token, and saves before returning. Returns the new CSRF token: the client
// must send it from now on. TODO(EBS-55, EBS-51): register and sign-in call this.
export async function startUserSession(req: Request, userId: string): Promise<string> {
    await new Promise<void>((resolve, reject) =>
        req.session.regenerate((err: unknown) => (err ? reject(err) : resolve())),
    );
    req.session.userId = userId;
    req.session.csrfToken = newCsrfToken();
    await new Promise<void>((resolve, reject) =>
        req.session.save((err: unknown) => (err ? reject(err) : resolve())),
    );
    return req.session.csrfToken;
}
