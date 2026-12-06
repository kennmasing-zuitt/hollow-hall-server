export const API_BASE = '/api';
export const API_VERSIONS = ['v1', 'v2'] as const;
export type ApiVersion = (typeof API_VERSIONS)[number];

export const versionPrefix = (v: ApiVersion) => `${API_BASE}/${v}`;

export const isApiVersion = (value: unknown): value is ApiVersion =>
    typeof value === 'string' && (API_VERSIONS as readonly string[]).includes(value);
