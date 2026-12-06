import { versionPrefix } from '../../../../core/config/api.js';

export const AUTH_BASE = '/auth';

export const AUTH_PATHS = {
    register: '/register',
    login: '/login',
} as const;

export const AUTH_URLS = {
    register: `${versionPrefix('v1')}${AUTH_BASE}${AUTH_PATHS.register}`,
    login: `${versionPrefix('v1')}${AUTH_BASE}${AUTH_PATHS.login}`,
} as const;
