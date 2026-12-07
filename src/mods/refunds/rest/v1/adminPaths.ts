import { versionPrefix } from '../../../../core/config/api.js';

export const ADMIN_REFUNDS_BASE = '/admin/refunds';

// `:id` is the booking's HHB reference: the refund belongs to the booking
export const ADMIN_REFUNDS_PATHS = {
    list: '/',
    retry: '/:id/retry',
} as const;

export const ADMIN_REFUNDS_URLS = {
    list: `${versionPrefix('v1')}${ADMIN_REFUNDS_BASE}`,
    retry: (ref: string): string => `${versionPrefix('v1')}${ADMIN_REFUNDS_BASE}/${ref}/retry`,
} as const;
