import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { atManila, useFakeClock, type FakeClock } from '../../../tests/fixtures/index.js';
import { EVENTS_URLS } from '../rest/v1/paths.js';
import { get, insertListed } from './events.helpers.js';

let clock: FakeClock;
beforeEach(() => {
    clock = useFakeClock('2026-12-06T10:00');
});
afterEach(() => clock.restore());

const read = async (id: unknown, status = 200): Promise<Record<string, unknown>> =>
    (await get(EVENTS_URLS.byId(String(id))).expect(status)).body as Record<string, unknown>;

describe('GET /events/:id', () => {
    it('returns one event in the public shape', async () => {
        const doc = await insertListed('Wakas at Simula', {
            startsAt: atManila('2026-12-20T18:00'),
            category: 'P-Pop',
        });
        const body = await read(doc._id);

        expect(body).toMatchObject({
            id: String(doc._id),
            title: 'Wakas at Simula',
            city: 'Parañaque',
            venue: 'SMDC Festival Grounds, Parañaque',
            status: 'scheduled',
            soldOut: false,
        });
        expect(body.tiers).toHaveLength(1);
        expect(body).not.toHaveProperty('_id');
        expect(body).not.toHaveProperty('visibility');
    });

    it('never shows a draft: 404', async () => {
        const draft = await insertListed('Draft', { status: 'draft' });
        expect(await read(draft._id, 404)).toEqual({ message: 'Event not found.' });
    });

    it('shows an unlisted event by its link', async () => {
        const hidden = await insertListed('Hidden', { visibility: 'unlisted' });
        expect(await read(hidden._id)).toMatchObject({ title: 'Hidden' });
    });

    it('shows a cancelled event with status cancelled', async () => {
        const cancelled = await insertListed('Cancelled', { status: 'cancelled' });
        expect(await read(cancelled._id)).toMatchObject({ status: 'cancelled' });
    });

    it('shows a started event with status past', async () => {
        const past = await insertListed('Past', { startsAt: atManila('2026-12-05T20:00') });
        expect(await read(past._id)).toMatchObject({ status: 'past' });
    });

    it('computes sold out from stock on the server', async () => {
        const doc = await insertListed('Sold out', {
            tiers: [
                {
                    id: 'ga',
                    name: 'General admission',
                    type: 'ga',
                    priceCentavos: 100_000,
                    quantity: 10,
                    sold: 10,
                    remaining: 0,
                    sortOrder: 1,
                    inclusions: [],
                },
            ],
        });
        const body = await read(doc._id);

        expect(body.soldOut).toBe(true);
        expect((body.tiers as { soldOut: boolean; remaining: number }[])[0]).toMatchObject({
            soldOut: true,
            remaining: 0,
        });
    });
});
