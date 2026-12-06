import type { AppModule } from '../../shared/shared.types.js';
import { eventsRouter as eventsRouterV1 } from './rest/v1/events.routes.js';
import { EVENTS_BASE } from './rest/v1/paths.js';

export const eventsModule: AppModule = {
    name: 'events',
    basePath: EVENTS_BASE,
    routers: {
        v1: eventsRouterV1,
    },
};
