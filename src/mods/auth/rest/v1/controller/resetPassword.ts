import type { Request, Response } from 'express';
import { SESSION_COOKIE_NAME, sessionCookieFlags } from '../../../../../core/config/session.js';
import { fieldErrors } from '../../../../../core/middleware/validate.js';
import { BadRequestError, ValidationError } from '../../../../../shared/errors/AppError.js';
import { authService } from '../../../service/index.js';
import { ResetPasswordInput, ResetToken } from '../dto/passwordReset.dto.js';

// The CSRF check (global middleware) has already passed. The token comes in the body, never in
// the URL. Order: token format (400), password rules (422), then the service (410 when the link
// is used, expired or unknown). No sign-in happens: the user signs in with the new password.
export const resetPassword = async (req: Request, res: Response): Promise<void> => {
    const body: unknown = req.body;
    const rawToken =
        typeof body === 'object' && body !== null ? (body as { token?: unknown }).token : undefined;
    const token = ResetToken.safeParse(rawToken);
    if (!token.success) throw new BadRequestError('This reset link is not valid.');

    const input = ResetPasswordInput.safeParse(body);
    if (!input.success) throw new ValidationError(fieldErrors(input.error));

    const { userId } = await authService.resetPassword({
        token: token.data,
        password: input.data.password,
    });

    // The transaction deleted every session document of this user, the caller's included. End
    // the caller's session here so express-session does not write the document back.
    if (req.session?.userId === userId) {
        await authService.endSession(req);
        res.clearCookie(SESSION_COOKIE_NAME, sessionCookieFlags());
    }

    res.set('Cache-Control', 'no-store');
    res.json({ message: 'Your password has been reset. Sign in with your new password.' });
};
