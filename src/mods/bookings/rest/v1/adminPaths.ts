import { versionPrefix } from '../../../../core/config/api.js';

export const ADMIN_BOOKINGS_BASE = '/admin/bookings';

// `export` is registered before `byId`, or `/:id` would take it. `:id` is the booking's HHB reference.
export const ADMIN_BOOKINGS_PATHS = {
    list: '/',
    export: '/export',
    byId: '/:id',
} as const;

export const ADMIN_BOOKINGS_URLS = {
    list: `${versionPrefix('v1')}${ADMIN_BOOKINGS_BASE}`,
    export: `${versionPrefix('v1')}${ADMIN_BOOKINGS_BASE}/export`,
    byId: (ref: string): string => `${versionPrefix('v1')}${ADMIN_BOOKINGS_BASE}/${ref}`,
} as const;
