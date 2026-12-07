import { versionPrefix } from '../../../../core/config/api.js';

// The payment routes live under two prefixes (`/holds/:id/...` and `/payments/:id`), so the
// module mounts at the API root and every route carries its full path.
export const PAYMENTS_BASE = '';

export const PAYMENTS_PATHS = {
    options: '/holds/:id/payment-options',
    start: '/holds/:id/payments',
    byId: '/payments/:id',
} as const;

export const PAYMENTS_URLS = {
    options: (holdId: string): string => `${versionPrefix('v1')}/holds/${holdId}/payment-options`,
    start: (holdId: string): string => `${versionPrefix('v1')}/holds/${holdId}/payments`,
    byId: (id: string): string => `${versionPrefix('v1')}/payments/${id}`,
} as const;
