import { Router } from 'express';
import { authController } from './controller/index.js';
import { authenticate } from '../../../../core/middleware/authenticate.js';
import { validate } from '../../../../core/middleware/validate.js';
import { LookupInput, RegisterInput } from './dto/auth.dto.js';
import { authLimiter, createLookupLimiter } from '../../../../core/middleware/rateLimit.js';
import { AUTH_PATHS } from './paths.js';

// `lookupLimit` is for tests; the app uses the LOOKUP_RATE_LIMIT_MAX setting.
export function createAuthRouter(options: { lookupLimit?: number } = {}): Router {
    const router = Router();
    router.get(AUTH_PATHS.csrf, authController.csrf);
    router.get(AUTH_PATHS.me, authenticate, authController.me);
    router.post(
        AUTH_PATHS.lookup,
        createLookupLimiter(options.lookupLimit),
        validate(LookupInput),
        authController.lookup,
    );
    router.post(AUTH_PATHS.register, authLimiter, validate(RegisterInput), authController.register);
    router.post(AUTH_PATHS.signOut, authController.signOut);
    return router;
}

export const authRouter = createAuthRouter();
