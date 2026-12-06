import type { Response } from 'express';
import { authService } from '../../../service/index.js';
import { RegisterInput } from '../dto/auth.dto.js';
import { PublicUser, toPublicUser } from '../dto/user.dto.js';
import { BodyRequest } from '../../../../../shared/types/http.types.js';

// Registering signs the new user in: the session id is replaced and the CSRF token rotates, so
// the client fetches the new token from GET /auth/csrf before its next write.
export const register = async (req: BodyRequest<RegisterInput>, res: Response): Promise<void> => {
    const user = await authService.register(req.validatedData as RegisterInput);
    await authService.startUserSession(req, String(user._id));

    res.set('Cache-Control', 'no-store');
    res.status(201).json({ user: toPublicUser(user) } satisfies { user: PublicUser });
};
