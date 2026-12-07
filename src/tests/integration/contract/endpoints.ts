// The 41 v1 endpoints of the Confluence page "Hollow Hall — REST API endpoints" (page 28934155,
// version 5, 2026-12-07). The page lists paths without the base URL; the client adds
// `VITE_API_URL=<origin>/api/v1`. `GET /health` is not one of the 41 (EBS-69 tests it apart).
// Do not edit this list to make a test pass: change it only when Kenneth changes the page.
// `contract-check` (scripts/verify/contract-check.mjs) compares this file with a saved copy of
// the page, so a drift in either direction is found without network access.

export type Access = 'public' | 'signedIn' | 'admin';
export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface Endpoint {
    method: Method;
    // As written on the page, root-relative, with `:id` where the page has it
    path: string;
    access: Access;
    // The success status of the page
    success: number;
    // POST, PUT, PATCH and DELETE need X-CSRF-Token
    write: boolean;
}

const row = (method: Method, path: string, access: Access, success: number): Endpoint => ({
    method,
    path,
    access,
    success,
    write: method !== 'GET',
});

export const ENDPOINTS: readonly Endpoint[] = [
    // Auth (8)
    row('GET', '/auth/csrf', 'public', 200),
    row('GET', '/auth/me', 'signedIn', 200),
    row('POST', '/auth/sign-in', 'public', 200),
    row('POST', '/auth/lookup', 'public', 200),
    row('POST', '/auth/register', 'public', 201),
    row('POST', '/auth/sign-out', 'public', 200),
    row('POST', '/auth/forgot-password', 'public', 200),
    row('POST', '/auth/reset-password', 'public', 200),
    // Account (3)
    row('GET', '/account/profile', 'signedIn', 200),
    row('PATCH', '/account/profile', 'signedIn', 200),
    row('POST', '/account/profile/photo', 'signedIn', 200),
    // Events (4)
    row('GET', '/events', 'public', 200),
    row('GET', '/events/search', 'public', 200),
    row('GET', '/events/pick', 'public', 200),
    row('GET', '/events/:id', 'public', 200),
    // Holds (5)
    row('POST', '/holds', 'signedIn', 201),
    row('GET', '/holds/:id', 'signedIn', 200),
    row('PUT', '/holds/:id', 'signedIn', 200),
    row('DELETE', '/holds/:id', 'signedIn', 204),
    row('GET', '/holds/:id/payment-options', 'signedIn', 200),
    // Payments (2)
    row('POST', '/holds/:id/payments', 'signedIn', 201),
    row('GET', '/payments/:id', 'signedIn', 200),
    // Enquiries (1)
    row('POST', '/enquiries', 'signedIn', 201),
    // Bookings (3)
    row('GET', '/bookings', 'signedIn', 200),
    row('GET', '/bookings/:id', 'signedIn', 200),
    row('POST', '/bookings/:id/cancel', 'signedIn', 200),
    // Admin: events (7)
    row('GET', '/admin/events', 'admin', 200),
    row('POST', '/admin/events', 'admin', 201),
    row('GET', '/admin/events/pick', 'admin', 200),
    row('GET', '/admin/events/:id', 'admin', 200),
    row('PATCH', '/admin/events/:id', 'admin', 200),
    row('POST', '/admin/events/:id/publish', 'admin', 200),
    row('POST', '/admin/events/:id/cancel', 'admin', 200),
    // Admin: bookings (3)
    row('GET', '/admin/bookings', 'admin', 200),
    row('GET', '/admin/bookings/export', 'admin', 200),
    row('GET', '/admin/bookings/:id', 'admin', 200),
    // Admin: refunds (2)
    row('GET', '/admin/refunds', 'admin', 200),
    row('POST', '/admin/refunds/:id/retry', 'admin', 200),
    // Admin: enquiries (3)
    row('GET', '/admin/enquiries', 'admin', 200),
    row('GET', '/admin/enquiries/:id', 'admin', 200),
    row('POST', '/admin/enquiries/:id/replies', 'admin', 201),
];

export const pairKey = (e: Pick<Endpoint, 'method' | 'path'>): string => `${e.method} ${e.path}`;
export const V1 = '/api/v1';
export const V2 = '/api/v2';
export const urlOf = (e: Pick<Endpoint, 'path'>, version: string = V1): string =>
    `${version}${e.path}`;
