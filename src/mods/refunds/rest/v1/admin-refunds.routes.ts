import { Router } from 'express';
import { authenticate } from '../../../../core/middleware/authenticate.js';
import { requireAdmin } from '../../../../core/middleware/requireAdmin.js';
import { validate } from '../../../../core/middleware/validate.js';
import { ADMIN_REFUNDS_PATHS } from './adminPaths.js';
import { refundsController } from './controllers/index.js';
import { AdminRefundsQuery } from './dto/adminRefundsQuery.dto.js';

// Administrators only. One read and one write (the retry); the write also needs the CSRF token
// (global middleware).
export const adminRefundsRouter = Router();
adminRefundsRouter.use(authenticate, requireAdmin);
adminRefundsRouter.get(
    ADMIN_REFUNDS_PATHS.list,
    validate(AdminRefundsQuery, 'query'),
    refundsController.listAdminRefunds,
);
adminRefundsRouter.post(ADMIN_REFUNDS_PATHS.retry, refundsController.retryRefund);
