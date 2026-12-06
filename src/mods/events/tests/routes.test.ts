import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { atManila, newId, useFakeClock, type FakeClock } from '../../../tests/fixtures/index.js';
import { EVENTS_URLS } from '../rest/v1/paths.js';
import { get, insertListed } from './events.helpers.js';

let clock: FakeClock;
beforeEach(() => {
    clock = useFakeClock('2026-12-06T10:00');
});
afterEach(() => clock.restore());

describe('events routes on an empty database', () => {
    it('GET /events is an empty array', async () => {
        const res = await get(EVENTS_URLS.list).expect(200);
        expect(res.body).toEqual([]);
    });

    it('GET /events/search is an empty envelope with one page', async () => {
        const res = await get(EVENTS_URLS.search).expect(200);
        expect(res.body).toEqual({
            items: [],
            page: 1,
            pageSize: 12,
            total: 0,
            totalPages: 1,
            venues: [],
            categories: [],
        });
    });

    it('GET /events/pick is { event: null }', async () => {
        const res = await get(EVENTS_URLS.pick).expect(200);
        expect(res.body).toEqual({ event: null });
    });
});

describe('GET /events/:id errors', () => {
    it('answers 404 { message } for a well-formed id that does not exist', async () => {
        const res = await get(EVENTS_URLS.byId(String(newId()))).expect(404);
        expect(res.body).toEqual({ message: 'Event not found.' });
    });

    it.each(['not-an-id', '123', '000000000000000000000000zz', '%7B%24ne%3A1%7D'])(
        'answers 404 { message } for the malformed id %s',
        async (id) => {
            const res = await get(`${EVENTS_URLS.list}/${id}`).expect(404);
            expect(res.body).toEqual({ message: 'Event not found.' });
        },
    );
});

describe('static paths before /:id', () => {
    it('/events/search and /events/pick are never read as ids', async () => {
        await insertListed('Only Event', { startsAt: atManila('2026-12-20T20:00'), pick: true });

        const search = await get(EVENTS_URLS.search).expect(200);
        expect(search.body).toHaveProperty('items');
        expect(search.body).not.toHaveProperty('message');

        const pick = await get(EVENTS_URLS.pick).expect(200);
        expect(pick.body).toHaveProperty('event');
        expect((pick.body as { event: { title: string } }).event.title).toBe('Only Event');
    });

    it('the /api/v2 twins answer the same', async () => {
        await insertListed('Only Event', { startsAt: atManila('2026-12-20T20:00') });

        const v1 = await get('/api/v1/events/search').expect(200);
        const v2 = await get('/api/v2/events/search').expect(200);
        expect(v2.body).toEqual(v1.body);
        await get('/api/v2/events/pick').expect(200);
        await get('/api/v2/events').expect(200);
        await get(`/api/v2/events/${String(newId())}`).expect(404);
    });
});
