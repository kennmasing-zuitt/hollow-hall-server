// verify-hh flow `event-cancel` (EBS-67): the admin event cancel with the fake payment provider
// (PAYMENT_PROVIDER=fake; it charges nobody). Seeds the fixed events plus `Verify Holds`, empties
// holds, payments, bookings and counters of the verify database, signs in a customer, another
// customer, an admin and a visitor, and makes two REAL paid bookings (a mixed order and a GA order)
// plus one active hold through the API. It then drives POST /admin/events/:id/cancel: no session
// (401), a customer (403), an admin without the CSRF token (403), an unknown and a malformed id
// (404), nothing changed after the refusals, the cancel itself (200 { event, refundedCount: 2 },
// status cancelled, pick false), a repeat (409), the stored state (the active hold released, stock
// whole on every tier, both bookings cancelled with an event_cancelled refund that the fake
// provider settled once, the paid holds still paid), the admin read (refunded true) and the refund
// list, a new hold on the event (refused), publish and PATCH (409), the cancel of the pick event
// (the pick is cleared), the v2 twin (200, then 409), and the owner's view of a cancelled booking.
// The server log may not hold a QR secret, the QR text, the buyer's e-mail, a cookie, a CSRF token
// or a provider id. The last step removes what it made and reseeds the events, because other flows
// expect the standard 21 and no hold, payment or booking.
import { readFileSync } from 'node:fs';
import mongoose from 'mongoose';
import { join } from 'node:path';
import { EVENT_IDS, buildHoldsEvent } from '../fixtures/events.mjs';
import { seedEvents } from './events.mjs';
import { resetPaymentData } from './payments.mjs';

const { ObjectId } = mongoose.Types;
const ADMIN = '/api/v1/admin/events';
const ADMIN_V2 = '/api/v2/admin/events';
const R_CANCEL = 'POST /api/v1/admin/events/:id/cancel';
const R_CANCEL_V2 = 'POST /api/v2/admin/events/:id/cancel';
const H = EVENT_IDS.holds;
const OK = { method: 'card', token: 'tok_test_ok_evcancel' };
const NOT_FOUND = { message: 'Event not found.' };
const ALREADY = { message: 'This event is already cancelled.' };
const MIXED = [
    { tierId: 'ga', qty: 2 },
    { tierId: 'vip', qty: 1 },
];
const GA1 = [{ tierId: 'ga', qty: 1 }];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function eventCancelFlow({ withVerifyDb, signInAs, Browser, rootDir }) {
    const step = (name, route, request, status, check) => ({ name, route, request, status, check });
    const post = (name, route, path, status, check, browser = 'admin', options = {}) =>
        step(name, route, (ctx) => ['POST', typeof path === 'function' ? path(ctx) : path, undefined, {}, { browser, ...options }], status, check); // prettier-ignore
    const buy = (name, key, lines) => ({
        name,
        custom: async (ctx) => {
            const hold = await ctx.cust.request('POST', '/api/v1/holds', { eventId: H, lines });
            const paying = await ctx.cust.request('POST', `/api/v1/holds/${hold.body?.hold?.id}/payments`, OK); // prettier-ignore
            const paid = await ctx.cust.request('GET', `/api/v1/payments/${paying.body?.payment?.id}`); // prettier-ignore
            ctx[key] = paid.body?.payment?.bookingRef;
            return {
                ok: hold.status === 201 && paying.status === 201 && paid.status === 200 &&
                    paid.body?.payment?.status === 'succeeded' && /^HHB-\d{6}-\d{4,}$/.test(ctx[key] ?? ''), // prettier-ignore
                detail: `hold ${hold.status}, payment ${paying.status}, read ${paid.status}`,
            };
        },
    }); // prettier-ignore
    const tiers = () =>
        withVerifyDb(async (db) => {
            const event = await db.collection('events').findOne({ _id: buildHoldsEvent()._id });
            return Object.fromEntries(event.tiers.map((t) => [t.id, { quantity: t.quantity, sold: t.sold, remaining: t.remaining }])); // prettier-ignore
        });
    const bookings = () =>
        withVerifyDb((db) => db.collection('bookings').find({}).sort({ createdAt: 1 }).toArray());
    const eventDoc = (id) =>
        withVerifyDb((db) => db.collection('events').findOne({ _id: new ObjectId(id) }));

    return {
        about: 'Admin event cancel with the fake provider: 401, customer 403, no CSRF 403, unknown / malformed id 404, nothing changed by refusals, 200 { event, refundedCount: 2 } (cancelled, pick false), repeat 409, active hold released, stock whole, both bookings cancelled with one event_cancelled refund each (settled once by the provider), paid holds stay paid, admin read refunded true, refund list, new hold refused, publish / PATCH 409, pick cleared, v2 twin, owner sees a cancelled booking, no secret or provider id in the server log',
        steps: [
            {
                name: 'seed the verify database (21 events + Verify Holds), empty holds, payments and bookings, sign in two customers, an admin and a visitor',
                custom: async (ctx) => {
                    await withVerifyDb(async (db) => {
                        await seedEvents(db);
                        await resetPaymentData(db);
                        await db.collection('events').insertOne(buildHoldsEvent());
                    });
                    ctx.cust = new Browser(ctx.browser.origin);
                    ctx.other = new Browser(ctx.browser.origin);
                    ctx.admin = new Browser(ctx.browser.origin);
                    ctx.anon = new Browser(ctx.browser.origin);
                    await signInAs(ctx.cust, 'verify-cust@example.com');
                    await signInAs(ctx.other, 'verify-other@example.com');
                    await signInAs(ctx.admin, 'verify-admin@example.com', { admin: true });
                    return { ok: Boolean(ctx.cust.sid && ctx.other.sid && ctx.admin.sid) };
                },
            },
            buy('buy 1: a mixed order (GA x2 + VIP x1, 7500 pesos)', 'b1', MIXED),
            buy('buy 2: a GA order (1 ticket, 1500 pesos)', 'b2', GA1),
            {
                name: 'another customer holds 3 GA tickets and does not pay: an active hold',
                custom: async (ctx) => {
                    const hold = await ctx.other.request('POST', '/api/v1/holds', { eventId: H, lines: [{ tierId: 'ga', qty: 3 }] }); // prettier-ignore
                    ctx.activeHold = hold.body?.hold?.id;
                    const t = await tiers();
                    ctx.tiersBefore = t;
                    const docs = await withVerifyDb((db) => db.collection('bookings').find({}, { projection: { qrSecret: 1 } }).toArray()); // prettier-ignore
                    ctx.secrets = docs.map((d) => d.qrSecret).filter(Boolean);
                    const payments = await withVerifyDb((db) => db.collection('payments').find().toArray()); // prettier-ignore
                    ctx.providerIds = payments.map((p) => p.providerPaymentId).filter(Boolean);
                    return {
                        ok: hold.status === 201 && t.ga.sold === 3 && t.ga.remaining === 94 && t.vip.sold === 1 && ctx.secrets.length === 2 && ctx.providerIds.length === 2, // prettier-ignore
                        detail: JSON.stringify(t),
                    };
                },
            },

            // ----- who may cancel
            post('no session: 401', R_CANCEL, `${ADMIN}/${H}/cancel`, 401, (b) => b?.message === 'Sign in required.', 'anon'), // prettier-ignore
            post('a customer: 403', R_CANCEL, `${ADMIN}/${H}/cancel`, 403, (b) => typeof b?.message === 'string', 'cust'), // prettier-ignore
            post('an administrator without the CSRF token: 403', R_CANCEL, `${ADMIN}/${H}/cancel`, 403, (b) => typeof b?.message === 'string', 'admin', { csrf: 'none' }), // prettier-ignore
            post('unknown event id: 404', R_CANCEL, `${ADMIN}/000000000000000000000000/cancel`, 404, (b) => same(b, NOT_FOUND)), // prettier-ignore
            post('text that is not an id: 404', R_CANCEL, `${ADMIN}/nope/cancel`, 404, (b) => same(b, NOT_FOUND)), // prettier-ignore
            {
                name: 'none of the refusals changed the event, the bookings or the stock',
                custom: async (ctx) => {
                    const event = await eventDoc(H);
                    const list = await bookings();
                    return { ok: event.status === 'on_sale' && list.every((b) => b.status === 'confirmed' && !b.refund) && same(await tiers(), ctx.tiersBefore) }; // prettier-ignore
                },
            },

            // ----- the admin cancels
            post('the administrator cancels Verify Holds: 200 { event, refundedCount: 2 }, status cancelled, pick false', R_CANCEL, `${ADMIN}/${H}/cancel`, 200, (b) =>
                Object.keys(b).sort().join() === 'event,refundedCount' && b.refundedCount === 2 && b.event.id === H && b.event.status === 'cancelled' &&
                b.event.pick === false && b.event.refundedCount === 2 && !JSON.stringify(b).includes('priceCentavos')), // prettier-ignore
            post('the same cancel again: 409 "This event is already cancelled."', R_CANCEL, `${ADMIN}/${H}/cancel`, 409, (b) => same(b, ALREADY)), // prettier-ignore
            {
                name: 'the provider settled both refunds once (attempts 1, the full amount of each booking, one key each)',
                custom: async () => {
                    let list = [];
                    for (let i = 0; i < 40; i += 1) {
                        list = await bookings();
                        if (list.length === 2 && list.every((b) => b.refund?.status === 'refunded'))
                            break;
                        await sleep(150);
                    }
                    const keys = new Set(list.map((b) => b.refund?.idempotencyKey));
                    const amounts = list.map((b) => b.refund?.amountCentavos).sort((a, b) => a - b);
                    return {
                        ok: list.length === 2 && list.every((b) => b.status === 'cancelled' && b.refund.status === 'refunded' && b.refund.attempts === 1 && b.refund.reason === 'event_cancelled') && keys.size === 2 && same(amounts, [150000, 750000]), // prettier-ignore
                        detail: JSON.stringify(
                            list.map((b) => [b.status, b.refund?.status, b.refund?.attempts]),
                        ),
                    };
                },
            },
            {
                name: 'stock is whole on every tier (GA 100, VIP 50, nothing sold), the active hold is released, both paid holds stay paid',
                custom: async (ctx) => {
                    const t = await tiers();
                    const holds = await withVerifyDb((db) =>
                        db.collection('holds').find({}).toArray(),
                    );
                    const active = holds.find((h) => String(h._id) === ctx.activeHold);
                    return {
                        ok: t.ga.sold === 0 && t.ga.remaining === 100 && t.vip.sold === 0 && t.vip.remaining === 50 && t.last.remaining === t.last.quantity && // prettier-ignore
                            active?.status === 'released' && holds.filter((h) => h.status === 'paid').length === 2 && holds.filter((h) => h.status === 'active').length === 0, // prettier-ignore
                        detail: JSON.stringify(t),
                    };
                },
            },
            step('admin read after the cancel: 200, cancelled, refunded true, refundedCount 2, no confirmed booking left', 'GET /api/v1/admin/events/:id', () => ['GET', `${ADMIN}/${H}`, undefined, {}, { browser: 'admin' }], 200, (b) =>
                b.event.status === 'cancelled' && b.event.refunded === true && b.event.refundedCount === 2 && b.event.bookingCount === 0 && b.event.pick === false), // prettier-ignore
            step(
                'admin refunds: both event_cancelled refunds are listed',
                'GET /api/v1/admin/refunds',
                () => ['GET', '/api/v1/admin/refunds', undefined, {}, { browser: 'admin' }],
                200,
                (b) => {
                    const rows = (b.items ?? []).filter((r) => r.reason === 'event_cancelled');
                    return rows.length === 2 && rows.every((r) => r.status === 'refunded' && r.event.id === H) && !JSON.stringify(b).includes('idempotencyKey'); // prettier-ignore
                },
            ),
            step('the owner reads a booking of the cancelled event: cancelled, refund refunded, no QR code', 'GET /api/v1/bookings/:id', (c) => ['GET', `/api/v1/bookings/${c.b1}`, undefined, {}, { browser: 'cust' }], 200, (b) =>
                b.booking.status === 'cancelled' && b.booking.refund.status === 'refunded' && b.booking.refund.amount === 7500 && !('qrCode' in b.booking)), // prettier-ignore

            // ----- nothing can be sold, changed or published any more
            {
                name: 'a new hold on the cancelled event is refused (4xx), and the stock is untouched',
                custom: async (ctx) => {
                    const res = await ctx.cust.request('POST', '/api/v1/holds', {
                        eventId: H,
                        lines: GA1,
                    });
                    const t = await tiers();
                    return { ok: res.status >= 400 && res.status < 500 && t.ga.remaining === 100 && t.ga.sold === 0, detail: `status ${res.status}` }; // prettier-ignore
                },
            },
            step('publish the cancelled event: 409', 'POST /api/v1/admin/events/:id/publish', () => ['POST', `${ADMIN}/${H}/publish`, undefined, {}, { browser: 'admin' }], 409, (b) => b?.message === 'A cancelled event cannot be published.'), // prettier-ignore
            step('PATCH the cancelled event: 409', 'PATCH /api/v1/admin/events/:id', () => ['PATCH', `${ADMIN}/${H}`, { title: 'Renamed' }, {}, { browser: 'admin' }], 409, (b) => b?.message === 'A cancelled event cannot be changed.'), // prettier-ignore

            // ----- the pick
            post('cancel the pick of the week: 200, pick false, refundedCount 0', R_CANCEL, `${ADMIN}/${EVENT_IDS.pick}/cancel`, 200, (b) => b.event.pick === false && b.event.status === 'cancelled' && b.refundedCount === 0 && b.event.refunded === true), // prettier-ignore
            step('admin pick: none', 'GET /api/v1/admin/events/pick', () => ['GET', `${ADMIN}/pick`, undefined, {}, { browser: 'admin' }], 200, (b) => (b.event ?? null) === null), // prettier-ignore

            // ----- v2 twin
            post('v2 twin: cancel Verify Show 02: 200', R_CANCEL_V2, `${ADMIN_V2}/${EVENT_IDS.show(2)}/cancel`, 200, (b) => b.event.status === 'cancelled' && b.refundedCount === 0), // prettier-ignore
            post('v2 twin: the same cancel again: 409', R_CANCEL_V2, `${ADMIN_V2}/${EVENT_IDS.show(2)}/cancel`, 409, (b) => same(b, ALREADY)), // prettier-ignore
            {
                name: 'remove the holds, payments, bookings, counters and the Verify Holds event this flow made, and reseed the 21 events',
                custom: async () => {
                    await withVerifyDb(async (db) => {
                        await resetPaymentData(db);
                        await seedEvents(db);
                    });
                    return { ok: true };
                },
            },
        ],
        // AGENTS section 7: the ticket secret, the QR text, the buyers, the sessions and the provider's ids never reach the log
        after: (state, ctx) => {
            const log = readFileSync(join(rootDir, state.processes.app.log), 'utf8');
            const secrets = {
                'QR secrets': ctx.secrets ?? [],
                'QR text': ['HHB1:'],
                'buyer e-mail': ['verify-cust@example.com', 'verify-other@example.com'],
                'card token': ['tok_test_ok_evcancel'],
                'provider payment ids': ctx.providerIds ?? [],
                'cookie value and CSRF token': [ctx.cust.cookie?.split('=')[1], ctx.cust.token, ctx.admin.token, ctx.admin.cookie?.split('=')[1]].filter(Boolean), // prettier-ignore
            };
            return Object.entries(secrets).map(([label, values]) => {
                const leaked = values.filter((v) => log.includes(v) || log.includes(decodeURIComponent(v))); // prettier-ignore
                return {
                    step: `the server log has no ${label}`,
                    ok: values.length > 0 && leaked.length === 0,
                    ...(leaked.length === 0 && values.length > 0 ? {} : { detail: `${leaked.length} found` }), // prettier-ignore
                };
            });
        },
    };
}
