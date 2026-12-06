import { Router } from 'express';
import { authController } from './controller/index.js';
import { authenticate } from '../../../../core/middleware/authenticate.js';
import { validate } from '../../../../core/middleware/validate.js';
import { RegisterInput } from './dto/auth.dto.js';
import { authLimiter } from '../../../../core/middleware/rateLimit.js';
import { AUTH_PATHS } from './paths.js';

export const authRouter = Router();

authRouter.get(AUTH_PATHS.csrf, authController.csrf);
authRouter.get(AUTH_PATHS.me, authenticate, authController.me);
authRouter.post(AUTH_PATHS.register, authLimiter, validate(RegisterInput), authController.register);
authRouter.post(AUTH_PATHS.signOut, authController.signOut);
