import { versionPrefix } from '../../../../core/config/api.js';

export const AUTH_BASE = '/auth';

export const AUTH_PATHS = {
    lookup: '/lookup',
    register: '/register',
    signIn: '/sign-in',
    csrf: '/csrf',
    me: '/me',
    signOut: '/sign-out',
} as const;

export const AUTH_URLS = {
    lookup: `${versionPrefix('v1')}${AUTH_BASE}${AUTH_PATHS.lookup}`,
    register: `${versionPrefix('v1')}${AUTH_BASE}${AUTH_PATHS.register}`,
    signIn: `${versionPrefix('v1')}${AUTH_BASE}${AUTH_PATHS.signIn}`,
    csrf: `${versionPrefix('v1')}${AUTH_BASE}${AUTH_PATHS.csrf}`,
    me: `${versionPrefix('v1')}${AUTH_BASE}${AUTH_PATHS.me}`,
    signOut: `${versionPrefix('v1')}${AUTH_BASE}${AUTH_PATHS.signOut}`,
} as const;
