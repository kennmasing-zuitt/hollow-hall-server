import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
    atManila,
    useFakeClock,
    type EventDoc,
    type FakeClock,
    type TierDoc,
} from '../../../tests/fixtures/index.js';
import { EVENTS_URLS } from '../rest/v1/paths.js';
import { gaTier, get, insertListed } from './events.helpers.js';

// "Now" is Sunday 2026-12-06 10:00 in Manila.
let clock: FakeClock;
beforeEach(() => {
    clock = useFakeClock('2026-12-06T10:00');
});
afterEach(() => clock.restore());

const SMDC = 'SMDC Festival Grounds, Parañaque';
const ARANETA = 'Araneta Coliseum, Quezon City';
const venue = (label: string, city: string) => ({
    label,
    name: label,
    address: label,
    detail: '',
    city,
});
const enquireTier = (): TierDoc => ({
    id: 'skybox',
    name: 'Skybox',
    type: 'enquire',
    priceCentavos: null,
    quantity: null,
    sold: 0,
    remaining: null,
    sortOrder: 1,
    inclusions: [],
});

interface Item {
    title: string;
    pick: boolean;
    status: string;
}
interface Result {
    items: Item[];
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    venues: string[];
    categories: string[];
}
const search = async (query = ''): Promise<Result> => {
    const res = await get(`${EVENTS_URLS.search}${query}`).expect(200);
    return res.body as Result;
};
const titles = (result: Result): string[] => result.items.map((item) => item.title);

async function seed(): Promise<void> {
    const at = (local: string, extra: Partial<EventDoc> = {}): Partial<EventDoc> => ({
        startsAt: atManila(local),
        gatesAt: new Date(atManila(local).getTime() - 3_600_000),
        ...extra,
    });
    await insertListed('Wakas at Simula', {
        ...at('2026-12-08T18:00'),
        acts: ['SB19', 'Gloc-9'],
        category: 'P-Pop',
        venue: venue(SMDC, 'Parañaque'),
        tiers: [gaTier(1500)],
    });
    await insertListed('Rock Night', {
        ...at('2026-12-16T20:00'),
        acts: ['Eraserheads'],
        category: 'Rock',
        venue: venue(ARANETA, 'Quezon City'),
        tiers: [gaTier(800)],
    });
    await insertListed('Jazz Evening', {
        ...at('2027-01-15T20:00'),
        acts: ['Ely Buendia'],
        category: 'Jazz',
        venue: venue(ARANETA, 'Quezon City'),
        tiers: [gaTier(3500)],
    });
    await insertListed('Tonight Only', {
        ...at('2026-12-06T20:00'),
        category: 'Rock',
        venue: venue(ARANETA, 'Quezon City'),
        tiers: [gaTier(500)],
    });
    await insertListed('Cancelled Fest', {
        ...at('2026-12-09T18:00'),
        status: 'cancelled',
        category: 'Rock',
        venue: venue(ARANETA, 'Quezon City'),
        tiers: [gaTier(100)],
    });
    // Never in a list: past, unlisted, draft
    await insertListed('Past Show', at('2026-12-05T20:00'));
    await insertListed('Hidden Show', at('2026-12-10T20:00', { visibility: 'unlisted' }));
    await insertListed('Draft Show', at('2026-12-11T20:00', { status: 'draft' }));
}

describe('GET /events/search', () => {
    it('lists upcoming listed events, earliest first, with cancelled last', async () => {
        await seed();
        const result = await search();

        expect(titles(result)).toEqual([
            'Tonight Only',
            'Wakas at Simula',
            'Rock Night',
            'Jazz Evening',
            'Cancelled Fest',
        ]);
        expect(result).toMatchObject({ page: 1, pageSize: 12, total: 5, totalPages: 1 });
    });

    it('returns venue and category lists from the listed upcoming events, whatever the filters', async () => {
        await seed();
        const result = await search('?category=Jazz&q=zzz');

        expect(result.items).toEqual([]);
        expect(result.venues).toEqual([ARANETA, SMDC].sort());
        expect(result.categories).toEqual(['Jazz', 'P-Pop', 'Rock']);
    });

    it('filters by text on the title and on act names, ignoring accents and case', async () => {
        await seed();
        await insertListed('Pañaque Nights', { startsAt: atManila('2026-12-12T20:00') });

        expect(titles(await search('?q=sb19'))).toEqual(['Wakas at Simula']);
        expect(titles(await search('?q=GLOC'))).toEqual(['Wakas at Simula']);
        expect(titles(await search('?q=eraser'))).toEqual(['Rock Night']);
        expect(titles(await search('?q=panaque'))).toEqual(['Pañaque Nights']);
        expect(titles(await search('?q=PAÑAQUE'))).toEqual(['Pañaque Nights']);
        expect(titles(await search('?q=%20%20'))).toHaveLength(6);
    });

    it('returns an empty page, not an error, when nothing matches', async () => {
        await seed();
        const result = await search('?q=zzzz');

        expect(result).toMatchObject({ items: [], total: 0, totalPages: 1, page: 1, pageSize: 12 });
    });

    it('filters by when: today, week (today + 7 days), month (today + 30 days), any', async () => {
        await seed();

        expect(titles(await search('?when=today'))).toEqual(['Tonight Only']);
        // Dec 6 to Dec 13: Tonight Only, Wakas (8th), Cancelled Fest (9th); Rock Night is the 16th
        expect(titles(await search('?when=week'))).toEqual([
            'Tonight Only',
            'Wakas at Simula',
            'Cancelled Fest',
        ]);
        // To Jan 5: everything except Jazz Evening (Jan 15)
        expect(titles(await search('?when=month'))).toHaveLength(4);
        expect(titles(await search('?when=any'))).toHaveLength(5);
        expect(titles(await search('?when='))).toHaveLength(5);
    });

    it('uses Manila days at midnight: 00:30 on the 7th is not today and 23:30 on the 6th is', async () => {
        await insertListed('Just After Midnight', { startsAt: atManila('2026-12-07T00:30') });
        await insertListed('Just Before Midnight', { startsAt: atManila('2026-12-06T23:30') });

        expect(titles(await search('?when=today'))).toEqual(['Just Before Midnight']);
        expect(titles(await search('?when=date&date=2026-12-07'))).toEqual(['Just After Midnight']);
        expect(titles(await search('?when=date&date=2026-12-06'))).toEqual([
            'Just Before Midnight',
        ]);
    });

    it('filters by one chosen date, and does not filter when the date is left out', async () => {
        await seed();

        expect(titles(await search('?when=date&date=2026-12-16'))).toEqual(['Rock Night']);
        expect(titles(await search('?when=date&date=2026-12-20'))).toEqual([]);
        // A day in the past never matches an upcoming event
        expect(titles(await search('?when=date&date=2026-12-05'))).toEqual([]);
        expect(titles(await search('?when=date'))).toHaveLength(5);
        // `date` without when=date is ignored
        expect(titles(await search('?date=2026-12-16'))).toHaveLength(5);
    });

    it('filters by venue label and by category, exactly', async () => {
        await seed();

        expect(titles(await search(`?venue=${encodeURIComponent(SMDC)}`))).toEqual([
            'Wakas at Simula',
        ]);
        expect(titles(await search('?category=Rock'))).toEqual([
            'Tonight Only',
            'Rock Night',
            'Cancelled Fest',
        ]);
        expect(titles(await search('?category=rock'))).toEqual([]);
        expect(titles(await search(`?venue=${encodeURIComponent(ARANETA)}&category=Jazz`))).toEqual(
            ['Jazz Evening'],
        );
    });

    it('filters by price band on the lowest tier price', async () => {
        await seed();
        await insertListed('Two Tiers', {
            startsAt: atManila('2026-12-20T20:00'),
            tiers: [
                gaTier(2000, { id: 'ga' }),
                gaTier(9000, { id: 'vip', type: 'vip', sortOrder: 2 }),
            ],
        });

        // Cancelled Fest costs 100 pesos, so it is under 1000 too (and last)
        expect(titles(await search('?price=under-1000'))).toEqual([
            'Tonight Only',
            'Rock Night',
            'Cancelled Fest',
        ]);
        expect(titles(await search('?price=1000-3000'))).toEqual(['Wakas at Simula', 'Two Tiers']);
        expect(titles(await search('?price=3000-plus'))).toEqual(['Jazz Evening']);
        // No event is free, so the free band is empty
        expect(titles(await search('?price=free'))).toEqual([]);
    });

    it('keeps an event with only an enquiry tier out of every price band but lists it for any price', async () => {
        await insertListed('Skybox Only', {
            startsAt: atManila('2026-12-20T20:00'),
            tiers: [enquireTier()],
        });

        expect(titles(await search())).toEqual(['Skybox Only']);
        for (const band of ['under-1000', '1000-3000', '3000-plus']) {
            expect(titles(await search(`?price=${band}`))).toEqual([]);
        }
    });

    it('sorts by soonest (default), latest and lowest price', async () => {
        await seed();

        expect(titles(await search('?sort=soonest'))).toEqual(titles(await search()));
        expect(titles(await search('?sort=latest'))).toEqual([
            'Jazz Evening',
            'Rock Night',
            'Wakas at Simula',
            'Tonight Only',
            'Cancelled Fest',
        ]);
        expect(titles(await search('?sort=price'))).toEqual([
            'Tonight Only',
            'Rock Night',
            'Wakas at Simula',
            'Jazz Evening',
            'Cancelled Fest',
        ]);
    });

    it('puts the pick first and cancelled events last, whatever the sort', async () => {
        await seed();
        await insertListed('Picked One', { startsAt: atManila('2026-12-30T20:00'), pick: true });

        const result = await search('?sort=latest');
        expect(result.items[0]).toMatchObject({ title: 'Picked One', pick: true });
        expect(result.items.at(-1)).toMatchObject({ title: 'Cancelled Fest', status: 'cancelled' });
    });

    it('pages 12 at a time, clamps a page past the end and keeps the total', async () => {
        for (let i = 1; i <= 13; i++) {
            await insertListed(`Show ${String(i).padStart(2, '0')}`, {
                startsAt: atManila(`2026-12-${String(6 + i).padStart(2, '0')}T20:00`),
            });
        }

        const first = await search();
        expect(first).toMatchObject({ page: 1, pageSize: 12, total: 13, totalPages: 2 });
        expect(first.items).toHaveLength(12);

        const second = await search('?page=2');
        expect(titles(second)).toEqual(['Show 13']);
        expect(second.page).toBe(2);

        const beyond = await search('?page=99');
        expect(beyond.page).toBe(2);
        expect(titles(beyond)).toEqual(['Show 13']);
    });

    it("accepts the client's empty values and its `area` parameter", async () => {
        await seed();
        const result = await search(
            '?q=&when=&date=&venue=&price=&category=&area=Metro%20Manila&sort=&page=',
        );

        expect(result.total).toBe(5);
    });

    it.each([
        ['when=soon', 'when'],
        ['when=date&date=2026-02-30', 'date'],
        ['date=2026-13-01', 'date'],
        ['date=12/16/2026', 'date'],
        ['price=cheap', 'price'],
        ['sort=popular', 'sort'],
        ['page=0', 'page'],
        ['page=-1', 'page'],
        ['page=1.5', 'page'],
        ['page=abc', 'page'],
        ['q=a&q=b', 'q'],
        [`q=${'x'.repeat(101)}`, 'q'],
    ])('answers 422 with { message, errors } for ?%s', async (query, field) => {
        const res = await get(`${EVENTS_URLS.search}?${query}`).expect(422);

        expect(res.body).toMatchObject({ message: expect.any(String) });
        expect(Object.keys((res.body as { errors: object }).errors)).toContain(field);
    });

    it('treats a text filter as plain text, never as a database operator', async () => {
        await seed();

        // The query parser keeps "venue[$ne]" as a plain, unknown key: nothing is filtered by it
        expect((await search('?venue[$ne]=x')).total).toBe(5);
        // And an operator-looking value only matches a venue with exactly that label
        expect((await search(`?venue=${encodeURIComponent('{"$ne":""}')}`)).total).toBe(0);
        expect((await search('?category=.*')).total).toBe(0);
    });
});
