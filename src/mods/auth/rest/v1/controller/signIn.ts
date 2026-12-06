import type { Response } from 'express';
import { authService } from '../../../service/index.js';
import { SignInInput } from '../dto/auth.dto.js';
import { PublicUser, toPublicUser } from '../dto/user.dto.js';
import { BodyRequest } from '../../../../../shared/types/http.types.js';

// The CSRF check (global middleware) has already passed. The session id is replaced and the CSRF
// token rotates, so the client fetches the new token from GET /auth/csrf before its next write.
// The session lives in the httpOnly cookie: no token goes in the body.
export const signIn = async (req: BodyRequest<SignInInput>, res: Response): Promise<void> => {
    const user = await authService.signIn(req.validatedData as SignInInput);
    await authService.startUserSession(req, String(user._id));

    res.set('Cache-Control', 'no-store');
    res.json({ user: toPublicUser(user) } satisfies { user: PublicUser });
};
