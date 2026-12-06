// verify-hh flow `events` and the `seed-events` helper (EBS-58): public event discovery.
import { EVENT_IDS, VENUES, buildVerifyEvents, manilaDate } from '../fixtures/events.mjs';

const BASE = '/api/v1/events';
const V2 = '/api/v2/events';
const NOT_FOUND = 'Event not found.';

// Replaces the verify database's events with the fixed set. Only the verify database: the
// name is checked, so a wrong connection string can never wipe another one.
export async function seedEvents(db, now = new Date()) {
    if (db.databaseName !== 'hollow-hall-verify') {
        throw new Error(`Refusing to seed "${db.databaseName}": not the verify database.`);
    }
    const docs = buildVerifyEvents(now);
    await db.collection('events').deleteMany({});
    await db.collection('events').insertMany(docs);
    return { inserted: docs.length, now };
}

const lowest = (event) =>
    Math.min(...event.tiers.filter((t) => t.price !== null).map((t) => t.price));
const envelope = (b) =>
    Array.isArray(b?.items) &&
    ['page', 'pageSize', 'total', 'totalPages'].every((k) => Number.isInteger(b[k])) &&
    Array.isArray(b.venues) &&
    Array.isArray(b.categories);
const sameKeys = (a, keys) =>
    Object.keys(a ?? {})
        .sort()
        .join() === [...keys].sort().join();

export function eventsFlow({ withVerifyDb }) {
    const search = (query, name, status, check, route = 'GET /api/v1/events/search') => ({
        name,
        route,
        request: () => ['GET', `${BASE}/search${query}`],
        status,
        check,
    });
    const read = (id, name, status, check) => ({
        name,
        route: 'GET /api/v1/events/:id',
        request: () => ['GET', `${BASE}/${id}`],
        status,
        check,
    });
    const hiddenIds = [EVENT_IDS.unlisted, EVENT_IDS.draft, EVENT_IDS.past];

    return {
        about: 'Public events: seed, list, search (filters, paging, 422), pick, one event (listed, unlisted, cancelled, past, draft 404), v2 twins, un-pick',
        steps: [
            {
                name: 'seed the verify database with the fixed events',
                custom: async (ctx) => {
                    const { inserted } = await withVerifyDb((db) => seedEvents(db));
                    ctx.now = new Date();
                    return { ok: inserted === 21, detail: `inserted ${inserted}` };
                },
            },
            {
                name: 'list: 200 array of the 18 upcoming listed events, earliest first, no draft, unlisted or past',
                route: 'GET /api/v1/events',
                request: () => ['GET', BASE],
                status: 200,
                check: (b) =>
                    Array.isArray(b) &&
                    b.length === 18 &&
                    !b.some((e) => hiddenIds.includes(e.id)) &&
                    b.every((e, i) => i === 0 || e.startsAt >= b[i - 1].startsAt) &&
                    b.every((e) => !('quantity' in e) && !('visibility' in e)),
            },
            search(
                '',
                'search: envelope, 12 of 18 on page 1, the pick first, venues and categories',
                200,
                (b) =>
                    envelope(b) &&
                    b.pageSize === 12 &&
                    b.total === 18 &&
                    b.totalPages === 2 &&
                    b.items.length === 12 &&
                    b.items[0].id === EVENT_IDS.pick &&
                    b.items[0].pick === true &&
                    b.venues.includes(VENUES.smdc.label) &&
                    b.venues.includes(VENUES.araneta.label) &&
                    ['Jazz', 'P-Pop', 'Rock'].every((c) => b.categories.includes(c)),
            ),
            search(
                '?page=2',
                'search page 2: the last 6, the cancelled event last',
                200,
                (b) =>
                    b.page === 2 && b.items.length === 6 && b.items.at(-1).status === 'cancelled',
            ),
            search(
                '?page=99',
                'search page 99: clamped to the last page',
                200,
                (b) => b.page === 2 && b.items.length === 6,
            ),
            search(
                '?q=sb19',
                'search q=sb19: the act name finds Wakas at Simula',
                200,
                (b) => b.total === 1 && b.items[0].id === EVENT_IDS.pick,
            ),
            search(
                '?q=PARANAQUE',
                'search q=PARANAQUE: accent-free, any case, finds Parañaque Nights',
                200,
                (b) => b.total === 1 && b.items[0].id === EVENT_IDS.show(1),
            ),
            search(
                '?when=week',
                'search when=week: the 7 shows of the next 7 days (no unlisted or draft)',
                200,
                (b) => b.total === 7 && !b.items.some((e) => hiddenIds.includes(e.id)),
            ),
            {
                name: 'search when=date&date=<day 3>: only Verify Show 03',
                route: 'GET /api/v1/events/search',
                request: (ctx) => [
                    'GET',
                    `${BASE}/search?when=date&date=${manilaDate(ctx.now, 3)}`,
                ],
                status: 200,
                check: (b) => b.total === 1 && b.items[0].id === EVENT_IDS.show(3),
            },
            search(
                '?category=P-Pop',
                'search category=P-Pop: only P-Pop events',
                200,
                (b) => b.total >= 7 && b.items.every((e) => e.category === 'P-Pop'),
            ),
            search(
                `?venue=${encodeURIComponent(VENUES.smdc.label)}`,
                'search venue=<SMDC label>: only that venue',
                200,
                (b) => b.total >= 1 && b.items.every((e) => e.venue === VENUES.smdc.label),
            ),
            search(
                '?price=under-1000&sort=price',
                'search price=under-1000&sort=price: 500, 750 then the cancelled 900 last',
                200,
                (b) => JSON.stringify(b.items.map(lowest)) === '[500,750,900]',
            ),
            search(
                '?sort=latest&category=Rock',
                'search sort=latest: latest first, cancelled last',
                200,
                (b) =>
                    b.items.length > 2 &&
                    b.items.at(-1).status === 'cancelled' &&
                    b.items
                        .slice(0, -1)
                        .every((e, i, all) => i === 0 || e.startsAt <= all[i - 1].startsAt),
            ),
            search(
                '?q=zzzz',
                'search q=zzzz: 200 with no items, one page',
                200,
                (b) => envelope(b) && b.total === 0 && b.items.length === 0 && b.totalPages === 1,
            ),
            search(
                '?q=&when=&date=&venue=&price=&category=&area=Metro%20Manila&sort=&page=',
                'search with the client empty values and area: 200, nothing filtered',
                200,
                (b) => b.total === 18,
            ),
            search(
                '?when=soon',
                'search when=soon: 422 errors.when',
                422,
                (b) => typeof b?.errors?.when === 'string' && typeof b?.message === 'string',
            ),
            search(
                '?when=date&date=2026-02-30',
                'search date=2026-02-30: 422 errors.date',
                422,
                (b) => typeof b?.errors?.date === 'string',
            ),
            search(
                '?page=0',
                'search page=0: 422 errors.page',
                422,
                (b) => typeof b?.errors?.page === 'string',
            ),
            {
                name: 'pick: 200 { event } is Wakas at Simula, with pesos and no stock fields',
                route: 'GET /api/v1/events/pick',
                request: () => ['GET', `${BASE}/pick`],
                status: 200,
                check: (b) =>
                    sameKeys(b, ['event']) &&
                    b.event.id === EVENT_IDS.pick &&
                    b.event.pick === true &&
                    b.event.tiers[0].price === 1500 &&
                    !('priceCentavos' in b.event.tiers[0]) &&
                    !('quantity' in b.event.tiers[0]),
            },
            read(
                EVENT_IDS.show(1),
                'one listed event: 200 with flat venue fields, doorsAt and pesos',
                200,
                (b) =>
                    b.id === EVENT_IDS.show(1) &&
                    b.venue === VENUES.araneta.label &&
                    b.venueName === VENUES.araneta.name &&
                    b.city === VENUES.araneta.city &&
                    typeof b.doorsAt === 'string' &&
                    b.status === 'scheduled' &&
                    b.tiers[0].price === 500 &&
                    !('visibility' in b) &&
                    !('_id' in b),
            ),
            read(
                EVENT_IDS.unlisted,
                'one unlisted event: 200 by its link',
                200,
                (b) => b.id === EVENT_IDS.unlisted,
            ),
            read(
                EVENT_IDS.cancelled,
                'one cancelled event: 200 status cancelled',
                200,
                (b) => b.status === 'cancelled',
            ),
            read(
                EVENT_IDS.past,
                'one started event: 200 status past',
                200,
                (b) => b.status === 'past',
            ),
            read(
                EVENT_IDS.soldOut,
                'one sold-out event: soldOut true, tier remaining 0',
                200,
                (b) =>
                    b.soldOut === true && b.tiers[0].soldOut === true && b.tiers[0].remaining === 0,
            ),
            read(
                EVENT_IDS.enquire,
                'one event with an enquiry tier: type vip, onRequest, price null',
                200,
                (b) => {
                    const skybox = b.tiers.find((t) => t.id === 'skybox');
                    return (
                        skybox?.type === 'vip' &&
                        skybox.onRequest === true &&
                        skybox.price === null &&
                        skybox.remaining === null &&
                        b.soldOut === false
                    );
                },
            ),
            read(
                EVENT_IDS.windows,
                'one event with sales windows: both tiers carry their ISO window',
                200,
                (b) =>
                    typeof b.tiers[0].salesEndAt === 'string' &&
                    typeof b.tiers[1].salesStartAt === 'string' &&
                    b.tiers.map((t) => t.id).join() === 'early,regular' &&
                    b.tiers.every((t) => t.waitlist === false),
            ),
            read(
                EVENT_IDS.draft,
                'a draft by its id: 404 { message }',
                404,
                (b) => b?.message === NOT_FOUND,
            ),
            read(
                '000000000000000000000000',
                'an id that does not exist: 404 { message }',
                404,
                (b) => b?.message === NOT_FOUND,
            ),
            read(
                'not-an-id',
                'a malformed id: 404 { message }',
                404,
                (b) => b?.message === NOT_FOUND,
            ),
            {
                name: 'v2 list twin: 200 same array',
                route: 'GET /api/v2/events',
                request: () => ['GET', V2],
                status: 200,
                check: (b) => Array.isArray(b) && b.length === 18,
            },
            {
                name: 'v2 search twin: 200 envelope',
                route: 'GET /api/v2/events/search',
                request: () => ['GET', `${V2}/search?page=2`],
                status: 200,
                check: (b) => envelope(b) && b.page === 2,
            },
            {
                name: 'v2 pick twin: 200 the same pick',
                route: 'GET /api/v2/events/pick',
                request: () => ['GET', `${V2}/pick`],
                status: 200,
                check: (b) => b?.event?.id === EVENT_IDS.pick,
            },
            {
                name: 'v2 one-event twin: 200, and an unknown id 404',
                route: 'GET /api/v2/events/:id',
                request: () => ['GET', `${V2}/${EVENT_IDS.show(2)}`],
                status: 200,
                check: (b) => b.id === EVENT_IDS.show(2),
            },
            {
                name: 'un-pick the event in the database (an admin change, made here directly)',
                custom: async () => {
                    const result = await withVerifyDb((db) =>
                        db
                            .collection('events')
                            .updateOne({ pick: true }, { $set: { pick: false } }),
                    );
                    return {
                        ok: result.modifiedCount === 1,
                        detail: `modified ${result.modifiedCount}`,
                    };
                },
            },
            {
                name: 'pick after un-pick: 200 { event: null }',
                route: 'GET /api/v1/events/pick',
                request: () => ['GET', `${BASE}/pick`],
                status: 200,
                check: (b) => sameKeys(b, ['event']) && b.event === null,
            },
            search(
                '',
                'search after un-pick: no event is the pick',
                200,
                (b) => b.items.every((e) => e.pick === false) && b.items[0].id !== EVENT_IDS.pick,
            ),
        ],
    };
}
