import { AppModule } from '../../shared/shared.types.js';
import { AUTH_BASE } from './rest/v1/paths.js';
import { authRouter as authRouterV1 } from './rest/v1/auth.routes.js';

export const authModule: AppModule = {
    name: 'auth',
    basePath: `${AUTH_BASE}`,
    routers: {
        v1: authRouterV1,
    },
};
