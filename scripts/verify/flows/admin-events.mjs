// verify-hh flow `admin-events` (EBS-59): administrator event editing and publishing.
// Seeds the fixed events first (the same set as `flow events`), signs an administrator and a
// customer in, then drives every admin route with its success and its main failures.
import { EVENT_IDS } from '../fixtures/events.mjs';
import { resetEnquiries } from './enquiries.mjs';
import { seedEvents } from './events.mjs';

const BASE = '/api/v1/admin/events';
const V2 = '/api/v2/admin/events';
const NOT_FOUND = 'Event not found.';
const DAY_MS = 24 * 60 * 60 * 1000;
const inDays = (n) => new Date(Date.now() + n * DAY_MS).toISOString();
const HOURS_BEFORE = (n, h) => new Date(Date.now() + n * DAY_MS - h * 3600_000).toISOString();

const fullBody = () => ({
    title: 'Verify Night',
    category: 'Bands',
    description: 'One night at the hall.',
    startsAt: inDays(30),
    gatesAt: HOURS_BEFORE(30, 2),
    venue: 'Hall A, Manila',
    venueName: 'Hall A',
    venueAddress: '1 Main Street',
    venueDetail: 'Gate 2',
    city: 'Manila',
    tiers: [{ name: 'General admission', type: 'ga', price: 1500, quantity: 100 }],
});

const sameKeys = (a, keys) =>
    Object.keys(a ?? {})
        .sort()
        .join() === [...keys].sort().join();
const validation = (b, field) =>
    b?.message === 'Check the highlighted fields.' && typeof b?.errors?.[field] === 'string';

export function adminEventsFlow({ withVerifyDb, signInAs, Browser }) {
    const step = (name, route, request, status, check) => ({
        name,
        route,
        request,
        status,
        check,
    });

    return {
        about: 'Admin events: seed, 401/403 on every route, list (counts, past, q, 422), create a draft, read, PATCH (flat venue, pesos, limits, 422 price 0 / 10.005 / 6 tiers, 409 sold tier, 422 quantity below sold, ignored fields), publish (422 problems, 200, again 200, 409 cancelled), pick (422, 200, replace, unlisted clears), CSRF 403, v2 twins',
        steps: [
            {
                name: 'seed the verify database and sign in an administrator and a customer',
                custom: async (ctx) => {
                    const { inserted } = await withVerifyDb((db) => seedEvents(db));
                    // `flow enquiries` leaves rows; this flow proves its routes write none
                    await withVerifyDb((db) => resetEnquiries(db));
                    ctx.admin = new Browser(ctx.browser.origin);
                    ctx.customer = new Browser(ctx.browser.origin);
                    ctx.anon = new Browser(ctx.browser.origin);
                    await signInAs(ctx.admin, 'verify-admin@example.com', { admin: true });
                    await signInAs(ctx.customer, 'verify-cust@example.com');
                    return { ok: inserted === 21 && Boolean(ctx.admin.sid && ctx.customer.sid) };
                },
            },

            // ----- who may call
            step(
                'list with no session: 401',
                `GET ${BASE}`,
                () => ['GET', BASE, undefined, {}, { browser: 'anon' }],
                401,
                (b) => b?.message === 'Sign in required.',
            ),
            step(
                'list as a customer: 403',
                `GET ${BASE}`,
                () => ['GET', BASE, undefined, {}, { browser: 'customer' }],
                403,
                (b) => b?.message === 'Administrators only.',
            ),
            step(
                'create as a customer: 403',
                `POST ${BASE}`,
                () => ['POST', BASE, undefined, {}, { browser: 'customer' }],
                403,
                (b) => b?.message === 'Administrators only.',
            ),
            step(
                'create with no CSRF token: 403',
                `POST ${BASE}`,
                () => ['POST', BASE, undefined, {}, { browser: 'admin', csrf: 'none' }],
                403,
                (b) => b?.message === 'Invalid CSRF token.',
            ),

            // ----- list
            step(
                'list: 200 envelope, 12 of 21, counts, on sale first',
                `GET ${BASE}`,
                () => ['GET', BASE, undefined, {}, { browser: 'admin' }],
                200,
                (b) =>
                    sameKeys(b, ['items', 'page', 'pageSize', 'total', 'totalPages', 'counts']) &&
                    b.pageSize === 12 &&
                    b.total === 21 &&
                    b.totalPages === 2 &&
                    b.items.length === 12 &&
                    b.items[0].status === 'on_sale' &&
                    JSON.stringify(b.counts) ===
                        JSON.stringify({ all: 21, on_sale: 18, draft: 1, past: 1, cancelled: 1 }) &&
                    !/priceCentavos|remaining/.test(JSON.stringify(b)),
            ),
            step(
                'list page 2: the last 9, past then cancelled at the end',
                `GET ${BASE}`,
                () => ['GET', `${BASE}?page=2`, undefined, {}, { browser: 'admin' }],
                200,
                (b) =>
                    b.page === 2 &&
                    b.items.length === 9 &&
                    b.items.at(-1).status === 'cancelled' &&
                    b.items.at(-2).status === 'past',
            ),
            step(
                'list status=past: only the started event, shown as past',
                `GET ${BASE}`,
                () => ['GET', `${BASE}?status=past`, undefined, {}, { browser: 'admin' }],
                200,
                (b) =>
                    b.total === 1 &&
                    b.items[0].id === EVENT_IDS.past &&
                    b.items[0].status === 'past' &&
                    b.counts.all === 21,
            ),
            step(
                'list q=sb19: one event, counts follow the text',
                `GET ${BASE}`,
                () => ['GET', `${BASE}?q=sb19`, undefined, {}, { browser: 'admin' }],
                200,
                (b) => b.total === 1 && b.items[0].id === EVENT_IDS.pick && b.counts.all === 1,
            ),
            step(
                'list status=bogus: 422 errors.status',
                `GET ${BASE}`,
                () => ['GET', `${BASE}?status=bogus`, undefined, {}, { browser: 'admin' }],
                422,
                (b) => validation(b, 'status'),
            ),

            // ----- create and read
            step(
                'create: 201 an empty draft',
                `POST ${BASE}`,
                () => ['POST', BASE, undefined, {}, { browser: 'admin' }],
                201,
                (b, ctx) => {
                    ctx.draftId = b?.event?.id;
                    return (
                        /^[0-9a-f]{24}$/.test(ctx.draftId) &&
                        b.event.status === 'draft' &&
                        b.event.title === '' &&
                        b.event.goLive === 'now' &&
                        b.event.visibility === 'public' &&
                        b.event.tiers.length === 0
                    );
                },
            ),
            step(
                'read the draft: 200 { event }',
                `GET ${BASE}/:id`,
                (ctx) => ['GET', `${BASE}/${ctx.draftId}`, undefined, {}, { browser: 'admin' }],
                200,
                (b, ctx) => b?.event?.id === ctx.draftId && b.event.status === 'draft',
            ),
            step(
                'read an unknown id: 404',
                `GET ${BASE}/:id`,
                () => [
                    'GET',
                    `${BASE}/000000000000000000000000`,
                    undefined,
                    {},
                    { browser: 'admin' },
                ],
                404,
                (b) => b?.message === NOT_FOUND,
            ),
            step(
                'read a malformed id: 404',
                `GET ${BASE}/:id`,
                () => ['GET', `${BASE}/not-an-id`, undefined, {}, { browser: 'admin' }],
                404,
                (b) => b?.message === NOT_FOUND,
            ),

            // ----- PATCH
            step(
                'PATCH a full form: 200, flat venue, pesos, still a draft',
                `PATCH ${BASE}/:id`,
                (ctx) => ['PATCH', `${BASE}/${ctx.draftId}`, fullBody(), {}, { browser: 'admin' }],
                200,
                (b) =>
                    b?.event?.title === 'Verify Night' &&
                    b.event.status === 'draft' &&
                    b.event.venue === 'Hall A, Manila' &&
                    b.event.venueName === 'Hall A' &&
                    b.event.city === 'Manila' &&
                    b.event.category === 'Bands' &&
                    b.event.capacity === 100 &&
                    b.event.tiers[0].price === 1500 &&
                    /^t_[0-9a-f]{8}$/.test(b.event.tiers[0].id) &&
                    !('priceCentavos' in b.event.tiers[0]),
            ),
            step(
                'PATCH with status, sold and remaining in the body: 200, they are ignored',
                `PATCH ${BASE}/:id`,
                (ctx) => [
                    'PATCH',
                    `${BASE}/${ctx.draftId}`,
                    { title: 'Verify Night', status: 'on_sale', sold: 999, remaining: 5 },
                    {},
                    { browser: 'admin' },
                ],
                200,
                (b) => b?.event?.status === 'draft' && b.event.sold === 0,
            ),
            step(
                'PATCH a 121-character title: 422 errors.title',
                `PATCH ${BASE}/:id`,
                (ctx) => [
                    'PATCH',
                    `${BASE}/${ctx.draftId}`,
                    { title: 'x'.repeat(121) },
                    {},
                    { browser: 'admin' },
                ],
                422,
                (b) => validation(b, 'title'),
            ),
            step(
                'PATCH a category outside the list: 422 errors.category',
                `PATCH ${BASE}/:id`,
                (ctx) => [
                    'PATCH',
                    `${BASE}/${ctx.draftId}`,
                    { category: 'Free' },
                    {},
                    { browser: 'admin' },
                ],
                422,
                (b) => validation(b, 'category'),
            ),
            step(
                'PATCH a tier price of 0: 422 errors["tiers.0.price"]',
                `PATCH ${BASE}/:id`,
                (ctx) => [
                    'PATCH',
                    `${BASE}/${ctx.draftId}`,
                    { tiers: [{ name: 'GA', type: 'ga', price: 0, quantity: 10 }] },
                    {},
                    { browser: 'admin' },
                ],
                422,
                (b) => validation(b, 'tiers.0.price'),
            ),
            step(
                'PATCH a price of 10.005 (a fraction of a centavo): 422, never rounded',
                `PATCH ${BASE}/:id`,
                (ctx) => [
                    'PATCH',
                    `${BASE}/${ctx.draftId}`,
                    { tiers: [{ name: 'GA', type: 'ga', price: 10.005, quantity: 10 }] },
                    {},
                    { browser: 'admin' },
                ],
                422,
                (b) => validation(b, 'tiers.0.price'),
            ),
            step(
                'PATCH 6 tiers: 422 errors.tiers',
                `PATCH ${BASE}/:id`,
                (ctx) => [
                    'PATCH',
                    `${BASE}/${ctx.draftId}`,
                    {
                        tiers: Array.from({ length: 6 }, (_, i) => ({
                            name: `T${i}`,
                            type: 'ga',
                            price: 100,
                            quantity: 10,
                        })),
                    },
                    {},
                    { browser: 'admin' },
                ],
                422,
                (b) => validation(b, 'tiers'),
            ),
            step(
                'PATCH removing a tier that has sold tickets: 409',
                `PATCH ${BASE}/:id`,
                () => [
                    'PATCH',
                    `${BASE}/${EVENT_IDS.soldOut}`,
                    { tiers: [] },
                    {},
                    { browser: 'admin' },
                ],
                409,
                (b) => b?.message === 'A tier with tickets sold cannot be removed.',
            ),
            step(
                'PATCH a quantity below the tickets sold: 422 errors["tiers.0.quantity"]',
                `PATCH ${BASE}/:id`,
                () => [
                    'PATCH',
                    `${BASE}/${EVENT_IDS.soldOut}`,
                    {
                        tiers: [
                            {
                                id: 'ga',
                                name: 'General admission',
                                type: 'ga',
                                price: 1200,
                                quantity: 5,
                            },
                        ],
                    },
                    {},
                    { browser: 'admin' },
                ],
                422,
                (b) => validation(b, 'tiers.0.quantity'),
            ),
            step(
                'PATCH a cancelled event: 409',
                `PATCH ${BASE}/:id`,
                () => [
                    'PATCH',
                    `${BASE}/${EVENT_IDS.cancelled}`,
                    { title: 'Too late' },
                    {},
                    { browser: 'admin' },
                ],
                409,
                (b) => b?.message === 'A cancelled event cannot be changed.',
            ),
            step(
                'PATCH an unknown id: 404',
                `PATCH ${BASE}/:id`,
                () => [
                    'PATCH',
                    `${BASE}/000000000000000000000000`,
                    { title: 'x' },
                    {},
                    { browser: 'admin' },
                ],
                404,
                (b) => b?.message === NOT_FOUND,
            ),
            step(
                'PATCH as a customer: 403',
                `PATCH ${BASE}/:id`,
                (ctx) => [
                    'PATCH',
                    `${BASE}/${ctx.draftId}`,
                    { title: 'Nope' },
                    {},
                    { browser: 'customer' },
                ],
                403,
                (b) => b?.message === 'Administrators only.',
            ),
            step(
                'PATCH with no CSRF token: 403',
                `PATCH ${BASE}/:id`,
                (ctx) => [
                    'PATCH',
                    `${BASE}/${ctx.draftId}`,
                    { title: 'Nope' },
                    {},
                    { browser: 'admin', csrf: 'none' },
                ],
                403,
                (b) => b?.message === 'Invalid CSRF token.',
            ),

            // ----- publish
            step(
                'create a second, empty draft',
                `POST ${BASE}`,
                () => ['POST', BASE, undefined, {}, { browser: 'admin' }],
                201,
                (b, ctx) => {
                    ctx.emptyId = b?.event?.id;
                    return Boolean(ctx.emptyId);
                },
            ),
            step(
                'publish the empty draft: 422 { message, problems }',
                `POST ${BASE}/:id/publish`,
                (ctx) => [
                    'POST',
                    `${BASE}/${ctx.emptyId}/publish`,
                    undefined,
                    {},
                    { browser: 'admin' },
                ],
                422,
                (b) =>
                    b?.message === 'This event is not ready to publish.' &&
                    Array.isArray(b.problems) &&
                    b.problems.includes('Add a title.') &&
                    b.problems.includes('Add at least one ticket tier.'),
            ),
            step(
                'publish with no CSRF token: 403',
                `POST ${BASE}/:id/publish`,
                (ctx) => [
                    'POST',
                    `${BASE}/${ctx.draftId}/publish`,
                    undefined,
                    {},
                    { browser: 'admin', csrf: 'none' },
                ],
                403,
                (b) => b?.message === 'Invalid CSRF token.',
            ),
            step(
                'publish as a customer: 403',
                `POST ${BASE}/:id/publish`,
                (ctx) => [
                    'POST',
                    `${BASE}/${ctx.draftId}/publish`,
                    undefined,
                    {},
                    { browser: 'customer' },
                ],
                403,
                (b) => b?.message === 'Administrators only.',
            ),
            step(
                'publish the full draft: 200 on_sale',
                `POST ${BASE}/:id/publish`,
                (ctx) => [
                    'POST',
                    `${BASE}/${ctx.draftId}/publish`,
                    undefined,
                    {},
                    { browser: 'admin' },
                ],
                200,
                (b, ctx) => b?.event?.id === ctx.draftId && b.event.status === 'on_sale',
            ),
            step(
                'publish again: 200, still on_sale',
                `POST ${BASE}/:id/publish`,
                (ctx) => [
                    'POST',
                    `${BASE}/${ctx.draftId}/publish`,
                    undefined,
                    {},
                    { browser: 'admin' },
                ],
                200,
                (b) => b?.event?.status === 'on_sale',
            ),
            step(
                'PATCH the published event with no tiers: 422 errors.tiers',
                `PATCH ${BASE}/:id`,
                (ctx) => [
                    'PATCH',
                    `${BASE}/${ctx.draftId}`,
                    { tiers: [] },
                    {},
                    { browser: 'admin' },
                ],
                422,
                (b) => validation(b, 'tiers'),
            ),
            step(
                'PATCH the published event to start before its doors: 422 errors.gatesAt',
                `PATCH ${BASE}/:id`,
                (ctx) => [
                    'PATCH',
                    `${BASE}/${ctx.draftId}`,
                    { startsAt: HOURS_BEFORE(30, 3) },
                    {},
                    { browser: 'admin' },
                ],
                422,
                (b) => validation(b, 'gatesAt'),
            ),
            step(
                'publish a cancelled event: 409',
                `POST ${BASE}/:id/publish`,
                () => [
                    'POST',
                    `${BASE}/${EVENT_IDS.cancelled}/publish`,
                    undefined,
                    {},
                    { browser: 'admin' },
                ],
                409,
                (b) => b?.message === 'A cancelled event cannot be published.',
            ),
            step(
                'publish an unknown id: 404',
                `POST ${BASE}/:id/publish`,
                () => [
                    'POST',
                    `${BASE}/000000000000000000000000/publish`,
                    undefined,
                    {},
                    { browser: 'admin' },
                ],
                404,
                (b) => b?.message === NOT_FOUND,
            ),
            step(
                'the published event is public: 200 scheduled',
                'GET /api/v1/events/:id',
                (ctx) => [
                    'GET',
                    `/api/v1/events/${ctx.draftId}`,
                    undefined,
                    {},
                    { browser: 'anon' },
                ],
                200,
                (b, ctx) =>
                    b?.id === ctx.draftId && b.status === 'scheduled' && b.tiers[0].price === 1500,
            ),

            // ----- pick
            step(
                'pick before: the seeded pick is Wakas at Simula',
                `GET ${BASE}/pick`,
                () => ['GET', `${BASE}/pick`, undefined, {}, { browser: 'admin' }],
                200,
                (b) =>
                    sameKeys(b, ['event']) &&
                    b.event?.id === EVENT_IDS.pick &&
                    sameKeys(b.event, ['id', 'title']),
            ),
            step(
                'PATCH pick:true on a draft: 422 errors.pick',
                `PATCH ${BASE}/:id`,
                (ctx) => [
                    'PATCH',
                    `${BASE}/${ctx.emptyId}`,
                    { pick: true },
                    {},
                    { browser: 'admin' },
                ],
                422,
                (b) => validation(b, 'pick'),
            ),
            step(
                'PATCH pick:true on the published event: 200, it is the pick',
                `PATCH ${BASE}/:id`,
                (ctx) => [
                    'PATCH',
                    `${BASE}/${ctx.draftId}`,
                    { pick: true },
                    {},
                    { browser: 'admin' },
                ],
                200,
                (b) => b?.event?.pick === true,
            ),
            step(
                'the old pick lost it in the same write',
                `GET ${BASE}/:id`,
                () => ['GET', `${BASE}/${EVENT_IDS.pick}`, undefined, {}, { browser: 'admin' }],
                200,
                (b) => b?.event?.pick === false,
            ),
            step(
                'pick now: the new event',
                `GET ${BASE}/pick`,
                () => ['GET', `${BASE}/pick`, undefined, {}, { browser: 'admin' }],
                200,
                (b, ctx) => b?.event?.id === ctx.draftId && b.event.title === 'Verify Night',
            ),
            step(
                'the public pick is the same event',
                'GET /api/v1/events/pick',
                () => ['GET', '/api/v1/events/pick', undefined, {}, { browser: 'anon' }],
                200,
                (b, ctx) => b?.event?.id === ctx.draftId,
            ),
            step(
                'PATCH visibility unlisted: 200, the pick is cleared in the same write',
                `PATCH ${BASE}/:id`,
                (ctx) => [
                    'PATCH',
                    `${BASE}/${ctx.draftId}`,
                    { visibility: 'unlisted' },
                    {},
                    { browser: 'admin' },
                ],
                200,
                (b) => b?.event?.visibility === 'unlisted' && b.event.pick === false,
            ),
            step(
                'pick after unlisting: { event: null }',
                `GET ${BASE}/pick`,
                () => ['GET', `${BASE}/pick`, undefined, {}, { browser: 'admin' }],
                200,
                (b) => sameKeys(b, ['event']) && b.event === null,
            ),
            step(
                'the public pick after unlisting: { event: null }',
                'GET /api/v1/events/pick',
                () => ['GET', '/api/v1/events/pick', undefined, {}, { browser: 'anon' }],
                200,
                (b) => b?.event === null,
            ),
            step(
                'PATCH pick:true on an unlisted event: 422',
                `PATCH ${BASE}/:id`,
                (ctx) => [
                    'PATCH',
                    `${BASE}/${ctx.draftId}`,
                    { pick: true },
                    {},
                    { browser: 'admin' },
                ],
                422,
                (b) => validation(b, 'pick'),
            ),

            // ----- v2 twins
            step(
                'v2 list twin: 200',
                `GET ${V2}`,
                () => ['GET', V2, undefined, {}, { browser: 'admin' }],
                200,
                (b) => b?.total === 23 && b.counts.all === 23,
            ),
            step(
                'v2 pick twin: 200',
                `GET ${V2}/pick`,
                () => ['GET', `${V2}/pick`, undefined, {}, { browser: 'admin' }],
                200,
                (b) => b?.event === null,
            ),
            step(
                'v2 create twin: 201',
                `POST ${V2}`,
                () => ['POST', V2, undefined, {}, { browser: 'admin' }],
                201,
                (b, ctx) => {
                    ctx.v2Id = b?.event?.id;
                    return b?.event?.status === 'draft';
                },
            ),
            step(
                'v2 read twin: 200',
                `GET ${V2}/:id`,
                (ctx) => ['GET', `${V2}/${ctx.v2Id}`, undefined, {}, { browser: 'admin' }],
                200,
                (b, ctx) => b?.event?.id === ctx.v2Id,
            ),
            step(
                'v2 PATCH twin: 200',
                `PATCH ${V2}/:id`,
                (ctx) => [
                    'PATCH',
                    `${V2}/${ctx.v2Id}`,
                    { title: 'V2 draft' },
                    {},
                    { browser: 'admin' },
                ],
                200,
                (b) => b?.event?.title === 'V2 draft',
            ),
            step(
                'v2 publish twin: 422 (the draft is not complete)',
                `POST ${V2}/:id/publish`,
                (ctx) => ['POST', `${V2}/${ctx.v2Id}/publish`, undefined, {}, { browser: 'admin' }],
                422,
                (b) => Array.isArray(b?.problems),
            ),
            {
                name: 'no hold, payment, booking, enquiry or counter was written',
                custom: async () => {
                    const counts = await withVerifyDb(async (db) => {
                        const out = {};
                        for (const name of [
                            'holds',
                            'payments',
                            'bookings',
                            'enquiries',
                            'counters',
                        ]) {
                            out[name] = await db.collection(name).countDocuments();
                        }
                        return out;
                    });
                    return {
                        ok: Object.values(counts).every((n) => n === 0),
                        detail: JSON.stringify(counts),
                    };
                },
            },
        ],
    };
}
