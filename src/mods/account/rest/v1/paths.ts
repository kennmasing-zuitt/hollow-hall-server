import { versionPrefix } from '../../../../core/config/api.js';

export const ACCOUNT_BASE = '/account';

export const ACCOUNT_PATHS = {
    profile: '/profile',
    profilePhoto: '/profile/photo',
} as const;

export const ACCOUNT_URLS = {
    profile: `${versionPrefix('v1')}${ACCOUNT_BASE}${ACCOUNT_PATHS.profile}`,
    profilePhoto: `${versionPrefix('v1')}${ACCOUNT_BASE}${ACCOUNT_PATHS.profilePhoto}`,
} as const;
