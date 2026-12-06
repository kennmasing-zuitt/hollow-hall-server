import type { AppModule } from '../../shared/shared.types.js';
import { holdsRouter as holdsRouterV1 } from './rest/v1/holds.routes.js';
import { HOLDS_BASE } from './rest/v1/paths.js';

export const holdsModule: AppModule = {
    name: 'holds',
    basePath: HOLDS_BASE,
    routers: {
        v1: holdsRouterV1,
    },
};
