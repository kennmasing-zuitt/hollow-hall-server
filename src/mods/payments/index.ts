import type { AppModule } from '../../shared/shared.types.js';
import { paymentsRouter as paymentsRouterV1 } from './rest/v1/payments.routes.js';
import { PAYMENTS_BASE } from './rest/v1/paths.js';
import { registerPaymentLease } from './service/index.js';

// The hold's payment lease (3A): holds asks this module whether an attempt is in flight
registerPaymentLease();

export const paymentsModule: AppModule = {
    name: 'payments',
    basePath: PAYMENTS_BASE,
    routers: {
        v1: paymentsRouterV1,
    },
};
