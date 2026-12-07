import type { AppModule } from '../../shared/shared.types.js';
import { adminRefundsRouter as adminRefundsRouterV1 } from './rest/v1/admin-refunds.routes.js';
import { ADMIN_REFUNDS_BASE } from './rest/v1/adminPaths.js';

// Refunds have no collection of their own: the refund is embedded in the booking (ERD `bookings`).
// This module holds the rules that move it and the admin routes; every database call goes through
// the bookings service.
export const adminRefundsModule: AppModule = {
    name: 'admin-refunds',
    basePath: ADMIN_REFUNDS_BASE,
    routers: {
        v1: adminRefundsRouterV1,
    },
};
