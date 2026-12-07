import { versionPrefix } from '../../../../core/config/api.js';

export const BOOKINGS_BASE = '/bookings';

// `:id` is the booking's HHB reference
export const BOOKINGS_PATHS = {
    list: '/',
    byId: '/:id',
    cancel: '/:id/cancel',
} as const;

export const BOOKINGS_URLS = {
    list: `${versionPrefix('v1')}${BOOKINGS_BASE}`,
    byId: (ref: string): string => `${versionPrefix('v1')}${BOOKINGS_BASE}/${ref}`,
    cancel: (ref: string): string => `${versionPrefix('v1')}${BOOKINGS_BASE}/${ref}/cancel`,
} as const;
