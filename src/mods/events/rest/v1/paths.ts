import { versionPrefix } from '../../../../core/config/api.js';

export const EVENTS_BASE = '/events';

// `search` and `pick` are static: the routes file registers them before `/:id`.
export const EVENTS_PATHS = {
    list: '/',
    search: '/search',
    pick: '/pick',
    byId: '/:id',
} as const;

export const EVENTS_URLS = {
    list: `${versionPrefix('v1')}${EVENTS_BASE}`,
    search: `${versionPrefix('v1')}${EVENTS_BASE}${EVENTS_PATHS.search}`,
    pick: `${versionPrefix('v1')}${EVENTS_BASE}${EVENTS_PATHS.pick}`,
    byId: (id: string): string => `${versionPrefix('v1')}${EVENTS_BASE}/${id}`,
} as const;
