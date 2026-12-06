import type { AppModule } from '../../shared/shared.types.js';
import { adminEnquiriesRouter as adminEnquiriesRouterV1 } from './rest/v1/admin-enquiries.routes.js';
import { ADMIN_ENQUIRIES_BASE } from './rest/v1/adminPaths.js';
import { enquiriesRouter as enquiriesRouterV1 } from './rest/v1/enquiries.routes.js';
import { ENQUIRIES_BASE } from './rest/v1/paths.js';

export const enquiriesModule: AppModule = {
    name: 'enquiries',
    basePath: ENQUIRIES_BASE,
    routers: {
        v1: enquiriesRouterV1,
    },
};

// The admin routes belong to this domain and share its service. A module has one base path, so
// they are a second module entry (as in events).
export const adminEnquiriesModule: AppModule = {
    name: 'admin-enquiries',
    basePath: ADMIN_ENQUIRIES_BASE,
    routers: {
        v1: adminEnquiriesRouterV1,
    },
};
