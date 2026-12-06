import { versionPrefix } from '../../../../core/config/api.js';

export const ADMIN_EVENTS_BASE = '/admin/events';

// `pick` is static: the routes file registers it before `/:id`.
export const ADMIN_EVENTS_PATHS = {
    list: '/',
    pick: '/pick',
    byId: '/:id',
    publish: '/:id/publish',
} as const;

export const ADMIN_EVENTS_URLS = {
    list: `${versionPrefix('v1')}${ADMIN_EVENTS_BASE}`,
    pick: `${versionPrefix('v1')}${ADMIN_EVENTS_BASE}${ADMIN_EVENTS_PATHS.pick}`,
    byId: (id: string): string => `${versionPrefix('v1')}${ADMIN_EVENTS_BASE}/${id}`,
    publish: (id: string): string => `${versionPrefix('v1')}${ADMIN_EVENTS_BASE}/${id}/publish`,
} as const;
