// Test-only module: the sign-in routes do not exist yet (EBS-51, EBS-55), so tests sign a user in
// through this route, which calls the same startUserSession that those routes will call.
import { Router } from 'express';
import type { AppModule } from '../../../shared/shared.types.js';
import { mods } from '../../index.js';
import { authService } from '../service/index.js';

const router = Router();
router.post('/sign-in-as', async (req, res) => {
    const { userId } = req.body as { userId: string };
    res.json({ token: await authService.startUserSession(req, userId) });
});

export const TEST_SIGN_IN_AS = '/api/v1/test-auth/sign-in-as';
export const testAuthModule: AppModule = {
    name: 'test-auth',
    basePath: '/test-auth',
    routers: { v1: router },
};

// The product modules plus the test route
export const modsWithTestAuth: AppModule[] = [...mods, testAuthModule];
