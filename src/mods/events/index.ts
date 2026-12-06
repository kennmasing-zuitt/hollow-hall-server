import type { AppModule } from '../../shared/shared.types.js';
import { adminEventsRouter as adminEventsRouterV1 } from './rest/v1/admin-events.routes.js';
import { ADMIN_EVENTS_BASE } from './rest/v1/adminPaths.js';
import { eventsRouter as eventsRouterV1 } from './rest/v1/events.routes.js';
import { EVENTS_BASE } from './rest/v1/paths.js';

export const eventsModule: AppModule = {
    name: 'events',
    basePath: EVENTS_BASE,
    routers: {
        v1: eventsRouterV1,
    },
};

// The admin routes belong to this domain and share its service. A module has one base path, so
// they are a second module entry.
export const adminEventsModule: AppModule = {
    name: 'admin-events',
    basePath: ADMIN_EVENTS_BASE,
    routers: {
        v1: adminEventsRouterV1,
    },
};
