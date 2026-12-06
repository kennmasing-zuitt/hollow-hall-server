import { Router } from 'express';
import { authenticate } from '../../../../core/middleware/authenticate.js';
import { requireAdmin } from '../../../../core/middleware/requireAdmin.js';
import { validate } from '../../../../core/middleware/validate.js';
import { ADMIN_ENQUIRIES_PATHS } from './adminPaths.js';
import { enquiriesController } from './controllers/index.js';
import { AdminEnquiriesQuery } from './dto/adminListQuery.dto.js';

// Administrators only. Reads only: the reply route is EBS-70.
export const adminEnquiriesRouter = Router();
adminEnquiriesRouter.use(authenticate, requireAdmin);
adminEnquiriesRouter.get(
    ADMIN_ENQUIRIES_PATHS.list,
    validate(AdminEnquiriesQuery, 'query'),
    enquiriesController.listAdminEnquiries,
);
adminEnquiriesRouter.get(ADMIN_ENQUIRIES_PATHS.byId, enquiriesController.getAdminEnquiry);
