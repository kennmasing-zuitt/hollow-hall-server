import { versionPrefix } from '../../../../core/config/api.js';

export const EXAMPLE_BASE = '/example';

export const EXAMPLE_PATHS = {
    collection: '/',
    byId: '/:id',
} as const;

export const EXAMPLE_URLS = {
    collection: `${versionPrefix('v1')}${EXAMPLE_BASE}`,
    byId: (id: string) => `${versionPrefix('v1')}${EXAMPLE_BASE}/${id}`,
} as const;
