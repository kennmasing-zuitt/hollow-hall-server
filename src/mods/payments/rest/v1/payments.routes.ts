import { Router } from 'express';
import { authenticate } from '../../../../core/middleware/authenticate.js';
import { paymentsController } from './controllers/index.js';
import { PAYMENTS_PATHS } from './paths.js';

// A signed-in buyer pays for their own hold and reads their own payment. `authenticate` is on each
// route, not on the router: this router is mounted at the API root, so a router-wide check would
// also catch requests meant for other modules. The CSRF check runs before this router; the body
// is checked in the controller.
export const paymentsRouter = Router();
paymentsRouter.get(PAYMENTS_PATHS.options, authenticate, paymentsController.getPaymentOptions);
paymentsRouter.post(PAYMENTS_PATHS.start, authenticate, paymentsController.startPayment);
paymentsRouter.get(PAYMENTS_PATHS.byId, authenticate, paymentsController.getPayment);
