import { AppModule } from '../../shared/shared.types.js';
import { ACCOUNT_BASE } from './rest/v1/paths.js';
import { accountRouter as accountRouterV1 } from './rest/v1/account.routes.js';

export const accountModule: AppModule = {
    name: 'account',
    basePath: `${ACCOUNT_BASE}`,
    routers: {
        v1: accountRouterV1,
    },
};
