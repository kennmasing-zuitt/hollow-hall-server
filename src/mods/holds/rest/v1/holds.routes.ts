import { Router } from 'express';
import { authenticate } from '../../../../core/middleware/authenticate.js';
import { holdsController } from './controllers/index.js';
import { HOLDS_PATHS } from './paths.js';

// A signed-in buyer holds, reads, changes and releases their own tickets. The CSRF check runs
// before this router; the body is checked in the controllers (the quantity error has its own shape).
export const holdsRouter = Router();
holdsRouter.use(authenticate);
holdsRouter.post(HOLDS_PATHS.create, holdsController.createHold);
holdsRouter.get(HOLDS_PATHS.byId, holdsController.getHold);
holdsRouter.put(HOLDS_PATHS.byId, holdsController.updateHold);
holdsRouter.delete(HOLDS_PATHS.byId, holdsController.releaseHold);
