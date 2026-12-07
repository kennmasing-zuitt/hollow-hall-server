// verify-hh flow `holds` (EBS-61): create, read, change and release holds.
// Seeds the fixed events (the same 21 as `flow events`) plus the `Verify Holds` event (GA 100,
// VIP 50, a `last` tier with 1 ticket), empties the holds of the verify database, signs in two
// customers and a visitor, then drives the routes (and their /api/v2 twins) with success and the
// main failures. Stock is read back through GET /events/:id after each change. The last step
// removes the holds and the extra event again (other flows check that no hold exists).
import mongoose from 'mongoose';
import { EVENT_IDS, buildCancelEvent, buildHoldsEvent } from '../fixtures/events.mjs';
import { seedEvents } from './events.mjs';

const BASE = '/api/v1/holds';
const V2 = '/api/v2/holds';
const GONE = 'This hold has ended.';
const NO_HOLD = 'Hold not found.';
const NO_EVENT = 'Event not found.';
const UNAVAILABLE = 'Those tickets are not available any more.';
const QTY = 'Choose between 1 and 6 tickets.';
const H = EVENT_IDS.holds;
const KEY = 'verify-holds-key-1';
const CAP = EVENT_IDS.holdCap;
// The three tiers of the Hold Cap event as the editor sends them (ids keep the stock); GA closes at `closes`
const capTiers = (closes) => [
    {
        id: 'ga',
        name: 'General admission',
        type: 'ga',
        price: 1500,
        quantity: 100,
        salesEndAt: closes,
    },
    { id: 'vip', name: 'VIP', type: 'vip', price: 4500, quantity: 50 },
    { id: 'last', name: 'Last row', type: 'ga', price: 999, quantity: 1 },
];

const sameKeys = (a, keys) =>
    Object.keys(a ?? {})
        .sort()
        .join() === [...keys].sort().join();
const tierOf = (b, id) => b?.tiers?.find((t) => t.id === id);
const lines = (...pairs) => ({
    eventId: H,
    lines: pairs.map(([tierId, qty]) => ({ tierId, qty })),
});
const qtyError = (b) => typeof b?.errors?.qty === 'string' && b.message === b.errors.qty;

// Removes every hold. Only the verify database: the name is checked.
export async function resetHolds(db) {
    if (db.databaseName !== 'hollow-hall-verify') {
        throw new Error(`Refusing to reset "${db.databaseName}": not the verify database.`);
    }
    return (await db.collection('holds').deleteMany({})).deletedCount;
}

export function holdsFlow({ withVerifyDb, signInAs, Browser }) {
    const step = (name, route, request, status, check) => ({ name, route, request, status, check });
    const post = (name, body, status, check, options = { browser: 'cust' }, headers = {}) =>
        step(name, `POST ${BASE}`, () => ['POST', BASE, body, headers, options], status, check);
    const at = (method, name, route, path, body, status, check, options = { browser: 'cust' }) =>
        step(name, `${method} ${route}`, (ctx) => [method, path(ctx), body, {}, options], status, check); // prettier-ignore
    const get = (name, path, status, check, browser = 'cust') =>
        at('GET', name, `${BASE}/:id`, path, undefined, status, check, { browser });
    const put = (name, path, body, status, check, options) =>
        at('PUT', name, `${BASE}/:id`, path, body, status, check, options);
    const del = (name, path, status, check, options) =>
        at('DELETE', name, `${BASE}/:id`, path, undefined, status, check, options);
    const stock = (name, expected) =>
        step(
            name,
            'GET /api/v1/events/:id',
            () => ['GET', `/api/v1/events/${H}`, undefined, {}, { browser: 'anon' }],
            200,
            (b) =>
                tierOf(b, 'ga')?.remaining === expected.ga &&
                tierOf(b, 'vip')?.remaining === expected.vip &&
                tierOf(b, 'last')?.remaining === expected.last,
        );
    const id = (key) => (ctx) => `${BASE}/${ctx[key]}`;
    const idV2 = (key) => (ctx) => `${V2}/${ctx[key]}`;
    const isHold = (b) =>
        sameKeys(b, ['hold']) &&
        [
            'id',
            'eventId',
            'status',
            'expiresAt',
            'holdMinutes',
            'event',
            'purchaser',
            'items',
            'qty',
            'total',
            'lines',
            'serverNow',
        ].every((k) => k in b.hold) && // prettier-ignore
        !/userId|idempotencyKey|totalCentavos|_id/.test(JSON.stringify(b));

    return {
        about: 'Holds: seed, create (single and lines form, duplicate tiers added together, 6 tickets, GA 20 / VIP 30 / mixed 30 minutes, DB prices, Idempotency-Key replay), 422 (7 in total, empty, fraction, text), 409 (enquiry, cancelled, sold out, sales windows, unknown tier, last ticket), 404, 401, CSRF 403, read (own, foreign 404), change (same deadline, stock moves by the difference, 422, 404, 410), release (204 twice, stock returned once), v2 twins, stock conserved',
        steps: [
            {
                name: 'seed the verify database (21 events + Verify Holds), empty the holds, sign in two customers',
                custom: async (ctx) => {
                    const { inserted } = await withVerifyDb(async (db) => {
                        const seeded = await seedEvents(db);
                        await resetHolds(db);
                        await db.collection('events').insertOne(buildHoldsEvent());
                        return seeded;
                    });
                    ctx.cust = new Browser(ctx.browser.origin);
                    ctx.other = new Browser(ctx.browser.origin);
                    ctx.anon = new Browser(ctx.browser.origin);
                    await signInAs(ctx.cust, 'verify-cust@example.com');
                    await signInAs(ctx.other, 'verify-other@example.com');
                    return { ok: inserted === 21 && Boolean(ctx.cust.sid && ctx.other.sid) };
                },
            },
            stock('the event before: GA 100, VIP 50, last 1', { ga: 100, vip: 50, last: 1 }),

            // ----- who may hold
            post('create with no session: 401', lines(['ga', 1]), 401, (b) => b?.message === 'Sign in required.', { browser: 'anon' }), // prettier-ignore
            post('create with no CSRF token: 403', lines(['ga', 1]), 403, (b) => b?.message === 'Invalid CSRF token.', { browser: 'cust', csrf: 'none' }), // prettier-ignore

            // ----- create
            post(
                'create, single-tier form: 201 { hold }, 20 minutes, GA 2 x 1500 = 3000, purchaser from the session, owner and prices from the body ignored',
                { eventId: H, tierId: 'ga', qty: 2, price: 1, total: 1, userId: '0'.repeat(24) },
                201,
                (b, ctx) => {
                    ctx.h1 = b?.hold?.id;
                    ctx.expires1 = b?.hold?.expiresAt;
                    const mins =
                        (Date.parse(b.hold.expiresAt) - Date.parse(b.hold.serverNow)) / 60000;
                    return (
                        isHold(b) &&
                        b.hold.status === 'active' &&
                        b.hold.holdMinutes === 20 &&
                        Math.round(mins) === 20 &&
                        b.hold.qty === 2 &&
                        b.hold.total === 3000 &&
                        b.hold.tierId === 'ga' &&
                        b.hold.tier?.type === 'ga' &&
                        b.hold.purchaser.name === 'Verify User' &&
                        b.hold.purchaser.email === 'verify-cust@example.com' &&
                        b.hold.event.acts.length === 1 &&
                        Array.isArray(b.hold.event.tiers) &&
                        b.hold.event.tiers.length === 3
                    );
                },
            ),
            post(
                'create, lines form: GA 2 + VIP 1 + GA 1 -> one GA line of 3, 30 minutes, total 9000',
                lines(['ga', 2], ['vip', 1], ['ga', 1]),
                201,
                (b, ctx) => {
                    ctx.h2 = b?.hold?.id;
                    return (
                        b.hold.holdMinutes === 30 &&
                        b.hold.qty === 4 &&
                        b.hold.total === 9000 &&
                        b.hold.items.length === 2 &&
                        b.hold.items[0].tierId === 'ga' &&
                        b.hold.items[0].qty === 3 &&
                        b.hold.items[1].tierId === 'vip'
                    );
                },
            ),
            post('create with 6 tickets (the most): 201', lines(['ga', 6]), 201, (b, ctx) => {
                ctx.h3 = b?.hold?.id;
                return b.hold.qty === 6 && b.hold.total === 9000;
            }),
            post(
                'create with an Idempotency-Key: 201',
                lines(['ga', 1]),
                201,
                (b, ctx) => {
                    ctx.hk = b?.hold?.id;
                    return b.hold.qty === 1;
                },
                { browser: 'cust' },
                { 'Idempotency-Key': KEY },
            ),
            post(
                'the same key again: 200 and the same hold (no second reservation)',
                lines(['ga', 1]),
                200,
                (b, ctx) => b?.hold?.id === ctx.hk,
                { browser: 'cust' },
                { 'Idempotency-Key': KEY },
            ),
            post(
                'a blank Idempotency-Key: 422',
                lines(['ga', 1]),
                422,
                (b) => typeof b?.errors?.['Idempotency-Key'] === 'string',
                { browser: 'cust' },
                { 'Idempotency-Key': ' ' },
            ),
            stock('stock after 5 holds: GA 100-2-3-6-1 = 88, VIP 49', { ga: 88, vip: 49, last: 1 }),

            // ----- 422
            post('create 7 tickets (4 GA + 3 VIP): 422 errors.qty', lines(['ga', 4], ['vip', 3]), 422, qtyError), // prettier-ignore
            post('create 7 tickets in one line: 422', lines(['ga', 7]), 422, (b) => b?.message === QTY && qtyError(b)), // prettier-ignore
            post('create the same tier twice, 3 + 4: 422', lines(['ga', 3], ['ga', 4]), 422, qtyError), // prettier-ignore
            post('create with an empty list: 422', lines(), 422, qtyError),
            post('create with all lines of 0: 422', lines(['ga', 0]), 422, qtyError),
            post('create with qty 1.5: 422', lines(['ga', 1.5]), 422, qtyError),
            post('create with qty "2" (text): 422', lines(['ga', '2']), 422, qtyError),
            post('create with qty -1: 422', lines(['ga', -1]), 422, qtyError),
            post('create with more than is left (last: 2 of 1): 422', lines(['last', 2]), 422, (b) => b?.errors?.qty === 'Choose between 1 and 1 tickets.'), // prettier-ignore
            post('create with no event id: 422', { tierId: 'ga', qty: 1 }, 422, (b) => typeof b?.errors?.eventId === 'string'), // prettier-ignore

            // ----- 404 and 409
            post('an event that does not exist: 404', { ...lines(['ga', 1]), eventId: '65f0000000000000000000ff' }, 404, (b) => b?.message === NO_EVENT), // prettier-ignore
            post('a malformed event id: 404', { ...lines(['ga', 1]), eventId: 'not-an-id' }, 404, (b) => b?.message === NO_EVENT), // prettier-ignore
            post('a draft event: 404', { ...lines(['ga', 1]), eventId: EVENT_IDS.draft }, 404, (b) => b?.message === NO_EVENT), // prettier-ignore
            post('an enquiry (Skybox) tier: 409', { eventId: EVENT_IDS.enquire, lines: [{ tierId: 'skybox', qty: 1 }] }, 409, (b) => b?.message === UNAVAILABLE), // prettier-ignore
            post('a cancelled event: 409', { eventId: EVENT_IDS.cancelled, lines: [{ tierId: 'ga', qty: 1 }] }, 409, (b) => b?.message === UNAVAILABLE), // prettier-ignore
            post('a sold out tier: 409', { eventId: EVENT_IDS.soldOut, lines: [{ tierId: 'ga', qty: 1 }] }, 409, (b) => b?.message === UNAVAILABLE), // prettier-ignore
            post('a tier whose sales ended (early bird): 409', { eventId: EVENT_IDS.windows, lines: [{ tierId: 'early', qty: 1 }] }, 409, (b) => b?.message === UNAVAILABLE), // prettier-ignore
            post('a tier whose sales have not opened (regular): 409', { eventId: EVENT_IDS.windows, lines: [{ tierId: 'regular', qty: 1 }] }, 409, (b) => b?.message === UNAVAILABLE), // prettier-ignore
            post('an unknown tier: 409', lines(['no-such-tier', 1]), 409, (b) => b?.message === UNAVAILABLE), // prettier-ignore

            // ----- the last ticket
            post('the last ticket: 201 for the first buyer', lines(['last', 1]), 201, (b, ctx) => {
                ctx.hl = b?.hold?.id;
                return b.hold.items[0].tierId === 'last';
            }),
            post('the last ticket again, another buyer: 409 sold out', lines(['last', 1]), 409, (b) => b?.message === UNAVAILABLE, { browser: 'other' }), // prettier-ignore
            stock('stock after the last ticket: last is 0, GA and VIP unchanged', {
                ga: 88,
                vip: 49,
                last: 0,
            }),

            // ----- read
            get('read own hold: 200 { hold } with event, purchaser, lines, serverNow, expiresAt', id('h1'), 200, (b, ctx) =>
                isHold(b) && b.hold.id === ctx.h1 && b.hold.expiresAt === ctx.expires1 && b.hold.status === 'active' &&
                b.hold.lines.at(-1).label === 'Delivery · e-ticket' && b.hold.event.tiers.length === 3 && !Number.isNaN(Date.parse(b.hold.serverNow))), // prettier-ignore
            get('read another user\'s hold: 404 (same as missing)', id('h1'), 404, (b) => b?.message === NO_HOLD, 'other'), // prettier-ignore
            get('read a hold that does not exist: 404', () => `${BASE}/65f0000000000000000000ff`, 404, (b) => b?.message === NO_HOLD), // prettier-ignore
            get('read a malformed id: 404', () => `${BASE}/not-an-id`, 404, (b) => b?.message === NO_HOLD), // prettier-ignore
            get('read with no session: 401', id('h1'), 401, (b) => b?.message === 'Sign in required.', 'anon'), // prettier-ignore

            // ----- change
            put('change GA 2 -> 3: 200, same expiresAt and holdMinutes, total 4500', id('h1'), { lines: [{ tierId: 'ga', qty: 3 }] }, 200, (b, ctx) =>
                b.hold.qty === 3 && b.hold.total === 4500 && b.hold.expiresAt === ctx.expires1 && b.hold.holdMinutes === 20), // prettier-ignore
            stock('stock after the change: GA 87', { ga: 87, vip: 49, last: 0 }),
            put('change to nothing (empty list): 422', id('h1'), { lines: [] }, 422, qtyError),
            put(
                'change to 7 tickets: 422',
                id('h1'),
                { lines: [{ tierId: 'ga', qty: 7 }] },
                422,
                qtyError,
            ),
            put('change to a sold out tier (last): 409', id('h1'), { lines: [{ tierId: 'ga', qty: 3 }, { tierId: 'last', qty: 1 }] }, 409, (b) => b?.message === UNAVAILABLE), // prettier-ignore
            put('change another user\'s hold: 404', id('h1'), { lines: [{ tierId: 'ga', qty: 1 }] }, 404, (b) => b?.message === NO_HOLD, { browser: 'other' }), // prettier-ignore
            put('change with no CSRF token: 403', id('h1'), { lines: [{ tierId: 'ga', qty: 1 }] }, 403, (b) => b?.message === 'Invalid CSRF token.', { browser: 'cust', csrf: 'none' }), // prettier-ignore
            stock('stock unchanged by the refused changes: GA 87', { ga: 87, vip: 49, last: 0 }),

            // ----- release
            del('release another user\'s hold: 404 (the hold stays)', id('h1'), 404, (b) => b?.message === NO_HOLD, { browser: 'other' }), // prettier-ignore
            del('release with no CSRF token: 403', id('h1'), 403, (b) => b?.message === 'Invalid CSRF token.', { browser: 'cust', csrf: 'none' }), // prettier-ignore
            del('release: 204 no body', id('h1'), 204, (b) => b === null || b === ''),
            stock('stock after the release: GA 90 (3 back)', { ga: 90, vip: 49, last: 0 }),
            del('release again: 204, nothing changes', id('h1'), 204),
            stock('stock after the second release: still GA 90', { ga: 90, vip: 49, last: 0 }),
            put(
                'change a released hold: 410',
                id('h1'),
                { lines: [{ tierId: 'ga', qty: 1 }] },
                410,
                (b) => b?.message === GONE,
            ),
            get(
                'read a released hold: 200, status released',
                id('h1'),
                200,
                (b) => b.hold.status === 'released',
            ),

            // ----- v2 twins
            step(
                'v2 create twin: 201',
                `POST ${V2}`,
                () => ['POST', V2, lines(['vip', 2]), {}, { browser: 'cust' }],
                201,
                (b, ctx) => {
                    ctx.hv2 = b?.hold?.id;
                    return b.hold.qty === 2 && b.hold.holdMinutes === 30;
                },
            ),
            at('GET', 'v2 read twin: 200', `${V2}/:id`, idV2('hv2'), undefined, 200, (b, ctx) => b.hold.id === ctx.hv2), // prettier-ignore
            at('PUT', 'v2 change twin: 200, VIP 2 -> 1', `${V2}/:id`, idV2('hv2'), { lines: [{ tierId: 'vip', qty: 1 }] }, 200, (b) => b.hold.qty === 1 && b.hold.total === 4500), // prettier-ignore
            at('DELETE', 'v2 release twin: 204', `${V2}/:id`, idV2('hv2'), undefined, 204),
            stock('stock after the v2 hold is released: GA 90, VIP 49, last 0', {
                ga: 90,
                vip: 49,
                last: 0,
            }),

            {
                name: 'stock is conserved (remaining + held = quantity), ended holds have endedAt, and no payment or booking was written',
                custom: async () => {
                    const result = await withVerifyDb(async (db) => {
                        const event = await db
                            .collection('events')
                            .findOne({ _id: buildHoldsEvent()._id });
                        const holds = await db.collection('holds').find().toArray();
                        const active = holds.filter((h) => h.status === 'active');
                        const heldBy = (tierId) =>
                            active.flatMap((h) => h.items).filter((l) => l.tierId === tierId).reduce((n, l) => n + l.qty, 0); // prettier-ignore
                        const conserved = event.tiers.every((t) => t.sold + heldBy(t.id) + t.remaining === t.quantity); // prettier-ignore
                        const other = {};
                        for (const name of ['payments', 'bookings']) {
                            other[name] = await db.collection(name).countDocuments();
                        }
                        return { conserved, holds, other };
                    });
                    const ended = result.holds.filter((h) => h.status !== 'active');
                    return {
                        ok:
                            result.conserved &&
                            result.holds.length === 6 &&
                            ended.length === 2 &&
                            ended.every(
                                (h) => h.status === 'released' && h.endedAt instanceof Date,
                            ) &&
                            Object.values(result.other).every((n) => n === 0),
                        detail: JSON.stringify({ conserved: result.conserved, holds: result.holds.length, ended: ended.length, other: result.other }), // prettier-ignore
                    };
                },
            },
            // ----- the deadline is capped at the sales close (EBS-105): its own event, moved by the admin through the API
            {
                name: 'cap: add the Verify Hold Cap event (3 days away) and sign in an admin',
                custom: async (ctx) => {
                    await withVerifyDb(
                        (db) =>
                        db.collection('events').insertOne(buildCancelEvent(CAP, 'Verify Hold Cap', new Date(Date.now() + 3 * 24 * 60 * 60 * 1000))), // prettier-ignore
                    );
                    ctx.admin = new Browser(ctx.browser.origin);
                    await signInAs(ctx.admin, 'verify-admin@example.com', { admin: true });
                    return { ok: Boolean(ctx.admin.sid) };
                },
            },
            {
                name: 'cap: the admin sets the GA sales close to 5 minutes from now: 200',
                custom: async (ctx) => {
                    ctx.closes = new Date(Date.now() + 5 * 60_000).toISOString();
                    const res = await ctx.admin.request('PATCH', `/api/v1/admin/events/${CAP}`, { tiers: capTiers(ctx.closes) }); // prettier-ignore
                    return {
                        ok:
                            res.status === 200 &&
                            res.body?.event?.tiers?.find((t) => t.id === 'ga')?.salesEndAt ===
                                ctx.closes,
                        detail: `HTTP ${res.status}`,
                    };
                },
            },
            step(
                'cap: a GA hold made now ends at the sales close, not 20 minutes from now: 201, expiresAt = salesEndAt',
                `POST ${BASE}`,
                () => [
                    'POST',
                    BASE,
                    { eventId: CAP, lines: [{ tierId: 'ga', qty: 2 }] },
                    {},
                    { browser: 'cust' },
                ],
                201,
                (b, ctx) => {
                    // prettier-ignore
                    ctx.capHold = b?.hold?.id;
                    const minutes =
                        (Date.parse(b.hold.expiresAt) - Date.parse(b.hold.serverNow)) / 60000;
                    return (
                        b.hold.expiresAt === ctx.closes &&
                        b.hold.holdMinutes === 20 &&
                        minutes > 4 &&
                        minutes < 5.01
                    );
                },
            ),
            at('PUT', 'cap: changing the tickets of that hold keeps the deadline (never grows): 200, same expiresAt', `${BASE}/:id`, id('capHold'), { lines: [{ tierId: 'ga', qty: 3 }] }, 200, (b, ctx) => b.hold.expiresAt === ctx.closes && b.hold.qty === 3), // prettier-ignore
            step(
                'cap: a VIP hold (no sales close) still lasts 30 minutes: 201, expiresAt about 30 minutes ahead',
                `POST ${BASE}`,
                () => [
                    'POST',
                    BASE,
                    { eventId: CAP, lines: [{ tierId: 'vip', qty: 1 }] },
                    {},
                    { browser: 'cust' },
                ],
                201,
                (b, ctx) => {
                    // prettier-ignore
                    ctx.capVip = b?.hold?.id;
                    const minutes =
                        (Date.parse(b.hold.expiresAt) - Date.parse(b.hold.serverNow)) / 60000;
                    return b.hold.holdMinutes === 30 && minutes > 29 && minutes < 30.01;
                },
            ),
            {
                name: 'cap: the admin moves the GA sales close to the past: 200',
                custom: async (ctx) => {
                    const past = new Date(Date.now() - 60_000).toISOString();
                    const res = await ctx.admin.request('PATCH', `/api/v1/admin/events/${CAP}`, { tiers: capTiers(past) }); // prettier-ignore
                    return { ok: res.status === 200, detail: `HTTP ${res.status}` };
                },
            },
            {
                // Review round 1, D-1: the edit cuts the hold that already exists, not only new ones
                name: 'cap: the edit cut the active GA hold to the new close (expiresAt <= now, still active) and left the VIP hold at about 30 minutes',
                custom: async (ctx) => {
                    const { ObjectId } = mongoose.Types;
                    const rows = await withVerifyDb((db) =>
                        db.collection('holds').find({ _id: { $in: [new ObjectId(ctx.capHold), new ObjectId(ctx.capVip)] } }).toArray()); // prettier-ignore
                    const ga = rows.find((h) => String(h._id) === ctx.capHold);
                    const vip = rows.find((h) => String(h._id) === ctx.capVip);
                    const vipMinutes = (vip?.expiresAt - Date.now()) / 60000;
                    return {
                        ok:
                            ga?.status === 'active' &&
                            ga.expiresAt.getTime() <= Date.now() &&
                            vip?.status === 'active' &&
                            vipMinutes > 28 &&
                            vipMinutes < 30.01,
                        detail: JSON.stringify({ gaExpiresAt: ga?.expiresAt, vipMinutes: Math.round(vipMinutes) }), // prettier-ignore
                    };
                },
            },
            step('cap: a new GA hold after the sales close: 409', `POST ${BASE}`, () => ['POST', BASE, { eventId: CAP, lines: [{ tierId: 'ga', qty: 1 }] }, {}, { browser: 'cust' }], 409, (b) => b?.message === UNAVAILABLE), // prettier-ignore
            at('PUT', 'cap: changing the GA hold after the live sales close: 410, the hold has ended', `${BASE}/:id`, id('capHold'), { lines: [{ tierId: 'ga', qty: 4 }] }, 410, (b) => b?.message === GONE), // prettier-ignore
            step('cap: paying for the GA hold after the live sales close: 410, no payment written', `POST /api/v1/holds/:id/payments`, (ctx) => ['POST', `${BASE}/${ctx.capHold}/payments`, { method: 'card', token: 'tok_test_ok_cap' }, {}, { browser: 'cust' }], 410, (b) => b?.message === GONE), // prettier-ignore
            {
                name: 'cap: the admin moves the event start (and gates) to 3 minutes from now: 200, and the VIP hold (no close) is cut to the new start',
                custom: async (ctx) => {
                    const { ObjectId } = mongoose.Types;
                    const start = new Date(Date.now() + 3 * 60_000);
                    const res = await ctx.admin.request('PATCH', `/api/v1/admin/events/${CAP}`, { startsAt: start.toISOString(), gatesAt: new Date(start.getTime() - 60_000).toISOString() }); // prettier-ignore
                    const vip = await withVerifyDb((db) =>
                        db.collection('holds').findOne({ _id: new ObjectId(ctx.capVip) })); // prettier-ignore
                    return {
                        ok: res.status === 200 && vip?.expiresAt?.getTime() === start.getTime(),
                        detail: `HTTP ${res.status}, vip expiresAt ${vip?.expiresAt?.toISOString()}`,
                    };
                },
            },
            {
                name: 'cap: no payment was written by the refused attempt',
                custom: async () => {
                    const n = await withVerifyDb((db) =>
                        db.collection('payments').countDocuments(),
                    );
                    return { ok: n === 0, detail: `${n} payments` };
                },
            },

            {
                // `flow admin-events` and `flow enquiries` check that no hold exists
                name: 'clean up: remove the holds and the Verify Holds and Hold Cap events, so the other flows start clean',
                custom: async () => {
                    const left = await withVerifyDb(async (db) => {
                        await resetHolds(db);
                        await db.collection('events').deleteOne({ _id: buildHoldsEvent()._id });
                        await db.collection('events').deleteOne({ _id: buildCancelEvent(CAP, '', new Date())._id }); // prettier-ignore
                        return db.collection('holds').countDocuments();
                    });
                    return { ok: left === 0, detail: `${left} holds left` };
                },
            },
        ],
    };
}
