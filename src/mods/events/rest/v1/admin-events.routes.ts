import { Router } from 'express';
import { authenticate } from '../../../../core/middleware/authenticate.js';
import { requireAdmin } from '../../../../core/middleware/requireAdmin.js';
import { validate } from '../../../../core/middleware/validate.js';
import { adminEventsController } from './controllers/admin/index.js';
import { AdminListQuery } from './dto/admin/adminListQuery.dto.js';
import { EventPatch } from './dto/admin/eventPatch.dto.js';
import { ADMIN_EVENTS_PATHS } from './adminPaths.js';

// Administrators only. The CSRF check runs for every write before this router. `/pick` is
// registered before `/:id` (the start-up route check enforces the order).
export const adminEventsRouter = Router();
adminEventsRouter.use(authenticate, requireAdmin);
adminEventsRouter.get(
    ADMIN_EVENTS_PATHS.list,
    validate(AdminListQuery, 'query'),
    adminEventsController.listAdminEvents,
);
adminEventsRouter.post(ADMIN_EVENTS_PATHS.list, adminEventsController.createDraft);
adminEventsRouter.get(ADMIN_EVENTS_PATHS.pick, adminEventsController.getAdminPick);
adminEventsRouter.get(ADMIN_EVENTS_PATHS.byId, adminEventsController.getAdminEvent);
adminEventsRouter.patch(
    ADMIN_EVENTS_PATHS.byId,
    validate(EventPatch),
    adminEventsController.updateEvent,
);
adminEventsRouter.post(ADMIN_EVENTS_PATHS.publish, adminEventsController.publishEvent);
adminEventsRouter.post(ADMIN_EVENTS_PATHS.cancel, adminEventsController.cancelEvent);
