import { Router } from 'express';
import { authenticate } from '../../../../core/middleware/authenticate.js';
import { requireAdmin } from '../../../../core/middleware/requireAdmin.js';
import { validate } from '../../../../core/middleware/validate.js';
import { ADMIN_BOOKINGS_PATHS } from './adminPaths.js';
import { bookingsController, createExportAdminBookings } from './controllers/index.js';
import { AdminBookingsFilter, AdminBookingsQuery } from './dto/adminBookingsQuery.dto.js';

// Administrators only, reads only. `/export` comes before `/:id`, or the id route would take it
// (the route loader refuses the other order). The option is for tests; the service has the bound.
export function createAdminBookingsRouter(options: { exportMax?: number } = {}): Router {
    const router = Router();
    router.use(authenticate, requireAdmin);
    router.get(
        ADMIN_BOOKINGS_PATHS.list,
        validate(AdminBookingsQuery, 'query'),
        bookingsController.listAdminBookings,
    );
    router.get(
        ADMIN_BOOKINGS_PATHS.export,
        validate(AdminBookingsFilter, 'query'),
        createExportAdminBookings(options.exportMax),
    );
    router.get(ADMIN_BOOKINGS_PATHS.byId, bookingsController.getAdminBooking);
    return router;
}

export const adminBookingsRouter = createAdminBookingsRouter();
