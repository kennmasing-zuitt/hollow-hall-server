import { versionPrefix } from '../../../../core/config/api.js';

export const HOLDS_BASE = '/holds';

export const HOLDS_PATHS = {
    create: '/',
    byId: '/:id',
} as const;

export const HOLDS_URLS = {
    create: `${versionPrefix('v1')}${HOLDS_BASE}`,
    byId: (id: string): string => `${versionPrefix('v1')}${HOLDS_BASE}/${id}`,
} as const;
