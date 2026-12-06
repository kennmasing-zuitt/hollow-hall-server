// Session constants that need no environment, so env.ts can use them.
export const SESSION_COOKIE_NAME = 'hh.sid';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// The local-only secret. Production start-up refuses it (validateSessionConfig).
export const DEV_SESSION_SECRET = 'dev-only-session-secret-change-me-0123456789abcdef';
