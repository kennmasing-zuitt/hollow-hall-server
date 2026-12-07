import type { AppModule } from '../../shared/shared.types.js';
import { ADMIN_BOOKINGS_BASE } from './rest/v1/adminPaths.js';
import { adminBookingsRouter as adminBookingsRouterV1 } from './rest/v1/admin-bookings.routes.js';
import { bookingsRouter as bookingsRouterV1 } from './rest/v1/bookings.routes.js';
import { BOOKINGS_BASE } from './rest/v1/paths.js';

export const bookingsModule: AppModule = {
    name: 'bookings',
    basePath: BOOKINGS_BASE,
    routers: {
        v1: bookingsRouterV1,
    },
};

// The admin reads belong to this domain and share its service. A module has one base path, so they
// are a second module entry (as in events and enquiries).
export const adminBookingsModule: AppModule = {
    name: 'admin-bookings',
    basePath: ADMIN_BOOKINGS_BASE,
    routers: {
        v1: adminBookingsRouterV1,
    },
};
