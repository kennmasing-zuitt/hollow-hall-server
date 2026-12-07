// One seeded world for the cross-module tests (EBS-69): customer A, customer B, an admin and a
// published event with a GA tier, a VIP tier and a Skybox (enquiry) tier. `specFor` gives, for any
// of the 41 endpoints, a request that succeeds for its owner, with a FRESH row behind it (a hold, a
// payment, a paid booking, an enquiry, a failed refund, a draft...), so one call never changes what
// the next call finds. Everything is made through the API or the fixtures; the payment provider is
// the fake one and mail goes to the kit's in-memory mailbox (no real address).
import type { Express } from 'express';
import type request from 'supertest';
import { buildTier, insertEnquiry, insertPasswordReset, type EventDoc } from '../fixtures/index.js';
import type { SessionClient } from '../sessionClient.js';
import { app, registerTestUser, signedInClient } from '../../mods/auth/tests/auth.helpers.js';
import { pngBytes } from '../../mods/account/tests/account.helpers.js';
import { paidOrder } from '../../mods/bookings/tests/cancel.helpers.js';
import { createDraft, fullBody } from '../../mods/events/tests/admin.helpers.js';
import {
    createdHold,
    holdBuyer,
    insertHoldEvent,
    single,
    vipTier,
    withLines,
} from '../../mods/holds/tests/holdRoutes.helpers.js';
import {
    anonClient,
    CARD,
    startedPayment,
    type PaymentKit,
} from '../../mods/payments/tests/payments.helpers.js';
import { refundCase } from '../../mods/refunds/tests/refunds.helpers.js';
import { enquiryBody, skyboxTier } from '../../mods/enquiries/tests/enquiries.helpers.js';
import { pairKey, urlOf, type Endpoint, type Method } from './contract/endpoints.js';

export { anonClient };

export interface Actor {
    client: SessionClient;
    userId: string;
    email: string;
}

export interface World {
    kit: PaymentKit;
    app: Express;
    a: Actor;
    b: Actor;
    admin: Actor;
    event: EventDoc;
}

export type Who = 'anon' | 'a' | 'admin';

export interface Spec {
    who: Who;
    method: Method;
    url: string;
    body?: Record<string, unknown>;
    // multipart: a small PNG in the field `photo`
    photo?: boolean;
    // The row belongs to customer A: customer B must get 404
    owned: boolean;
    // What a successful answer holds, from the page (undefined: the page says only the status)
    keys?: string[];
}

export const PASSWORD = 'Password123!';

export async function buildWorld(kit: PaymentKit): Promise<World> {
    const a = await holdBuyer({ email: 'customer.a@example.com' });
    const b = await holdBuyer({ email: 'customer.b@example.com' });
    const admin = await signedInClient({ admin: true, email: 'admin@example.com' });
    const event = await insertHoldEvent({
        tiers: [buildTier(), vipTier(), skyboxTier()],
    });
    return {
        kit,
        app,
        a: { ...a, email: 'customer.a@example.com' },
        b: { ...b, email: 'customer.b@example.com' },
        admin: { client: admin.client, userId: admin.userId, email: 'admin@example.com' },
        event,
    };
}

let counter = 0;
const nextEmail = (): string => `world-${(counter += 1)}@example.com`;

// A fresh active hold of customer A (1 GA ticket)
export const freshHold = async (w: World, qty = 1): Promise<string> =>
    (await createdHold(w.a.client, single(w.event, 'ga', qty))).id;

export const freshPaidRef = async (w: World): Promise<string> =>
    (await paidOrder([{ tierId: 'ga', qty: 1 }], w.a, w.event)).ref;

// The success request of one endpoint, with a fresh row behind it
export async function specFor(w: World, e: Endpoint): Promise<Spec> {
    const who: Who = e.access === 'admin' ? 'admin' : e.access === 'signedIn' ? 'a' : 'anon';
    const base = { who, method: e.method, owned: false } as const;
    const make = (path: string, extra: Partial<Spec> = {}): Spec => ({
        ...base,
        url: urlOf({ path }),
        ...extra,
    });
    const id = (): string => String(w.event._id);
    switch (pairKey(e)) {
        case 'GET /auth/csrf':
            return make(e.path, { keys: ['token'] });
        case 'GET /auth/me':
            return make(e.path, { keys: ['user'] });
        case 'POST /auth/sign-in': {
            const { user } = await registerTestUser({ email: nextEmail() });
            return make(e.path, {
                body: { email: user.email, password: PASSWORD },
                keys: ['user'],
            });
        }
        case 'POST /auth/lookup':
            return make(e.path, { body: { email: w.a.email }, keys: ['exists'] });
        case 'POST /auth/register':
            return make(e.path, {
                body: {
                    firstName: 'New',
                    lastName: 'Person',
                    email: nextEmail(),
                    password: PASSWORD,
                },
                keys: ['user'],
            });
        case 'POST /auth/sign-out':
            return make(e.path);
        case 'POST /auth/forgot-password':
            return make(e.path, { body: { email: w.a.email }, keys: ['message'] });
        case 'POST /auth/reset-password': {
            const { user } = await registerTestUser({ email: nextEmail() });
            const { token } = await insertPasswordReset(user._id);
            return make(e.path, { body: { token, password: 'AnotherPass456!' } });
        }
        case 'GET /account/profile':
            return make(e.path, { keys: ['profile'] });
        case 'PATCH /account/profile':
            return make(e.path, {
                body: { firstName: 'Ana', lastName: 'Reyes', city: 'Makati' },
                keys: ['profile', 'user'],
            });
        case 'POST /account/profile/photo':
            return make(e.path, { photo: true, keys: ['ok'] });
        case 'GET /events':
            return make(e.path);
        case 'GET /events/search':
            return make(e.path, {
                keys: ['categories', 'items', 'page', 'pageSize', 'total', 'totalPages', 'venues'],
            });
        case 'GET /events/pick':
            return make(e.path, { keys: ['event'] });
        case 'GET /events/:id':
            return make(`/events/${id()}`);
        case 'POST /holds':
            return make(e.path, { body: single(w.event, 'ga', 1), keys: ['hold'] });
        case 'GET /holds/:id':
            return make(`/holds/${await freshHold(w)}`, { owned: true, keys: ['hold'] });
        case 'PUT /holds/:id':
            return make(`/holds/${await freshHold(w)}`, {
                owned: true,
                body: { lines: [{ tierId: 'ga', qty: 2 }] },
                keys: ['hold'],
            });
        case 'DELETE /holds/:id':
            return make(`/holds/${await freshHold(w)}`, { owned: true });
        case 'GET /holds/:id/payment-options':
            return make(`/holds/${await freshHold(w)}/payment-options`, { owned: true });
        case 'POST /holds/:id/payments':
            return make(`/holds/${await freshHold(w)}/payments`, {
                owned: true,
                body: CARD,
                keys: ['payment'],
            });
        case 'GET /payments/:id': {
            const hold = await createdHold(w.a.client, single(w.event, 'ga', 1));
            const payment = await startedPayment({ buyer: w.a, hold });
            return make(`/payments/${payment.id}`, { owned: true, keys: ['payment'] });
        }
        case 'POST /enquiries':
            return make(e.path, { body: enquiryBody(w.event) });
        case 'GET /bookings':
            return make(e.path, { keys: ['bookings', 'page', 'pageSize', 'total', 'totalPages'] });
        case 'GET /bookings/:id':
            return make(`/bookings/${await freshPaidRef(w)}`, { owned: true, keys: ['booking'] });
        case 'POST /bookings/:id/cancel':
            return make(`/bookings/${await freshPaidRef(w)}/cancel`, {
                owned: true,
                keys: ['booking'],
            });
        case 'GET /admin/events':
            return make(e.path, { keys: ['items', 'page', 'pageSize', 'total', 'totalPages'] });
        case 'POST /admin/events':
            return make(e.path, { keys: ['event'] });
        case 'GET /admin/events/pick':
            return make(e.path, { keys: ['event'] });
        case 'GET /admin/events/:id':
            return make(`/admin/events/${id()}`, { keys: ['event'] });
        case 'PATCH /admin/events/:id': {
            const draft = await createDraft(w.admin.client, fullBody());
            return make(`/admin/events/${String(draft.id)}`, {
                body: { title: 'Renamed Night' },
                keys: ['event'],
            });
        }
        case 'POST /admin/events/:id/publish': {
            const draft = await createDraft(w.admin.client, fullBody());
            return make(`/admin/events/${String(draft.id)}/publish`, { keys: ['event'] });
        }
        case 'POST /admin/events/:id/cancel': {
            const other = await insertHoldEvent({ tiers: [buildTier(), vipTier()] });
            return make(`/admin/events/${String(other._id)}/cancel`, {
                keys: ['event', 'refundedCount'],
            });
        }
        case 'GET /admin/bookings':
            return make(e.path, { keys: ['items', 'page', 'pageSize', 'total', 'totalPages'] });
        case 'GET /admin/bookings/export':
            return make(e.path);
        case 'GET /admin/bookings/:id':
            return make(`/admin/bookings/${await freshPaidRef(w)}`, { keys: ['booking'] });
        case 'GET /admin/refunds':
            return make(e.path, {
                keys: ['counts', 'items', 'page', 'pageSize', 'total', 'totalPages'],
            });
        case 'POST /admin/refunds/:id/retry': {
            const failed = await refundCase(w.kit, { status: 'failed' });
            return make(`/admin/refunds/${failed.ref}/retry`);
        }
        case 'GET /admin/enquiries':
            return make(e.path, { keys: ['items', 'page', 'pageSize', 'total', 'totalPages'] });
        case 'GET /admin/enquiries/:id':
        case 'POST /admin/enquiries/:id/replies': {
            const doc = await insertEnquiry({
                eventId: w.event._id,
                email: w.a.email,
                name: 'Ana Reyes',
            });
            const path = `/admin/enquiries/${doc.ref}`;
            return e.method === 'GET'
                ? make(path)
                : make(`${path}/replies`, { body: { message: 'Thank you for asking.' } });
        }
        default:
            throw new Error(`No spec for ${pairKey(e)}`);
    }
}

// Sends the spec as `client` (a signed-in or anonymous browser)
export function send(client: SessionClient, spec: Spec): request.Test {
    const lower = spec.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
    const test = client[lower](spec.url);
    if (spec.photo) {
        return test.attach('photo', pngBytes(), { filename: 'a.png', contentType: 'image/png' });
    }
    if (spec.method !== 'GET') test.send(spec.body ?? {});
    return test;
}

export const clientOf = async (w: World, who: Who): Promise<SessionClient> =>
    who === 'admin' ? w.admin.client : who === 'a' ? w.a.client : anonClient();

export { withLines };
