import { Router } from 'express';
import { authController } from './controller/index.js';
import { authenticate } from '../../../../core/middleware/authenticate.js';
import { validate } from '../../../../core/middleware/validate.js';
import { LookupInput, RegisterInput, SignInInput } from './dto/auth.dto.js';
import { ForgotPasswordInput } from './dto/passwordReset.dto.js';
import {
    authLimiter,
    createAuthLimiter,
    createForgotPasswordEmailLimiter,
    createForgotPasswordIpLimiter,
    createLookupLimiter,
} from '../../../../core/middleware/rateLimit.js';
import { AUTH_PATHS } from './paths.js';

// The limit options are for tests; the app uses the LOOKUP_RATE_LIMIT_MAX, AUTH_RATE_LIMIT_MAX and
// FORGOT_PASSWORD_* settings.
export function createAuthRouter(
    options: {
        lookupLimit?: number;
        signInLimit?: number;
        forgotEmailLimit?: number;
        forgotIpLimit?: number;
        resetLimit?: number;
    } = {},
): Router {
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
    router.post(
        AUTH_PATHS.signIn,
        createAuthLimiter(options.signInLimit),
        validate(SignInInput),
        authController.signIn,
    );
    router.post(AUTH_PATHS.signOut, authController.signOut);
    // The email limiter reads the validated email, so it runs after `validate`.
    router.post(
        AUTH_PATHS.forgotPassword,
        createForgotPasswordIpLimiter(options.forgotIpLimit),
        validate(ForgotPasswordInput),
        createForgotPasswordEmailLimiter(options.forgotEmailLimit),
        authController.forgotPassword,
    );
    router.post(
        AUTH_PATHS.resetPassword,
        createAuthLimiter(options.resetLimit),
        authController.resetPassword,
    );
    return router;
}

export const authRouter = createAuthRouter();
