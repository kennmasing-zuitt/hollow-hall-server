import { versionPrefix } from '../../../../core/config/api.js';

export const ADMIN_ENQUIRIES_BASE = '/admin/enquiries';

// `:id` is the HHE reference
export const ADMIN_ENQUIRIES_PATHS = {
    list: '/',
    byId: '/:id',
    replies: '/:id/replies',
} as const;

export const ADMIN_ENQUIRIES_URLS = {
    list: `${versionPrefix('v1')}${ADMIN_ENQUIRIES_BASE}`,
    byRef: (ref: string): string => `${versionPrefix('v1')}${ADMIN_ENQUIRIES_BASE}/${ref}`,
    replies: (ref: string): string =>
        `${versionPrefix('v1')}${ADMIN_ENQUIRIES_BASE}/${ref}/replies`,
} as const;
