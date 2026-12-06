import { versionPrefix } from '../../../../core/config/api.js';

export const ENQUIRIES_BASE = '/enquiries';

export const ENQUIRIES_PATHS = {
    create: '/',
} as const;

export const ENQUIRIES_URLS = {
    create: `${versionPrefix('v1')}${ENQUIRIES_BASE}`,
} as const;
