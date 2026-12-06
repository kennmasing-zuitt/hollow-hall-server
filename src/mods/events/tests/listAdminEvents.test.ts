import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
    atManila,
    insertEvent,
    useFakeClock,
    type FakeClock,
} from '../../../tests/fixtures/index.js';
import { ADMIN_EVENTS_URLS, adminClient } from './admin.helpers.js';
import { inDays } from './events.helpers.js';

let clock: FakeClock;
beforeEach(() => {
    clock = useFakeClock('2026-12-06T10:00');
});
afterEach(() => clock.restore());

const titles = (body: { items: { title: string }[] }): string[] => body.items.map((e) => e.title);

describe('GET /admin/events', () => {
    it('is an empty envelope when there are no events', async () => {
        const admin = await adminClient();
        const res = await admin.get(ADMIN_EVENTS_URLS.list).expect(200);
        expect(res.body).toEqual({
            items: [],
            page: 1,
            pageSize: 12,
            total: 0,
            totalPages: 1,
            counts: { all: 0, on_sale: 0, draft: 0, past: 0, cancelled: 0 },
        });
    });

    it('derives past, orders on_sale, draft, past, cancelled, then by start, no date last', async () => {
        const admin = await adminClient();
        await insertEvent({ title: 'Cancelled', status: 'cancelled', startsAt: inDays(2) });
        await insertEvent({ title: 'Past', startsAt: atManila('2026-12-01T20:00') });
        await insertEvent({ title: 'Draft', status: 'draft', startsAt: inDays(3) });
        await insertEvent({ title: 'Later', startsAt: inDays(20) });
        await insertEvent({ title: 'Sooner', startsAt: inDays(5) });
        await admin.post(ADMIN_EVENTS_URLS.list).expect(201); // a draft with no date and no title

        const res = await admin.get(ADMIN_EVENTS_URLS.list).expect(200);
        expect(titles(res.body)).toEqual(['Sooner', 'Later', 'Draft', '', 'Past', 'Cancelled']);
        expect(res.body.items.map((e: { status: string }) => e.status)).toEqual([
            'on_sale',
            'on_sale',
            'draft',
            'draft',
            'past',
            'cancelled',
        ]);
        expect(res.body.counts).toEqual({ all: 6, on_sale: 2, draft: 2, past: 1, cancelled: 1 });
    });

    it('filters by status; counts follow the search text only', async () => {
        const admin = await adminClient();
        await insertEvent({ title: 'Rock One', acts: ['Band A'] });
        await insertEvent({ title: 'Rock Two', status: 'draft' });
        await insertEvent({ title: 'Jazz One', startsAt: atManila('2026-12-01T20:00') });

        const past = await admin.get(`${ADMIN_EVENTS_URLS.list}?status=past`).expect(200);
        expect(titles(past.body)).toEqual(['Jazz One']);
        expect(past.body.total).toBe(1);
        expect(past.body.counts).toEqual({ all: 3, on_sale: 1, draft: 1, past: 1, cancelled: 0 });

        const q = await admin.get(`${ADMIN_EVENTS_URLS.list}?q=rock&status=draft`).expect(200);
        expect(titles(q.body)).toEqual(['Rock Two']);
        expect(q.body.counts).toEqual({ all: 2, on_sale: 1, draft: 1, past: 0, cancelled: 0 });

        const act = await admin.get(`${ADMIN_EVENTS_URLS.list}?q=BAND%20a`).expect(200);
        expect(titles(act.body)).toEqual(['Rock One']);
    });

    it('treats q as plain text, not a pattern', async () => {
        const admin = await adminClient();
        await insertEvent({ title: 'Rock One' });
        const res = await admin
            .get(`${ADMIN_EVENTS_URLS.list}?q=${encodeURIComponent('.*')}`)
            .expect(200);
        expect(res.body.total).toBe(0);
    });

    it('pages by 12; a page past the end gives the last page', async () => {
        const admin = await adminClient();
        for (let n = 1; n <= 14; n++)
            await insertEvent({ title: `Show ${n}`, startsAt: inDays(n) });

        const one = await admin.get(ADMIN_EVENTS_URLS.list).expect(200);
        expect(one.body).toMatchObject({ page: 1, total: 14, totalPages: 2 });
        expect(one.body.items).toHaveLength(12);
        const two = await admin.get(`${ADMIN_EVENTS_URLS.list}?page=2`).expect(200);
        expect(titles(two.body)).toEqual(['Show 13', 'Show 14']);
        const far = await admin.get(`${ADMIN_EVENTS_URLS.list}?page=99`).expect(200);
        expect(far.body.page).toBe(2);
        expect(far.body.items).toHaveLength(2);
    });

    it('treats empty client values as not set', async () => {
        const admin = await adminClient();
        await insertEvent({ title: 'One' });
        const res = await admin.get(`${ADMIN_EVENTS_URLS.list}?q=&status=&page=`).expect(200);
        expect(res.body.total).toBe(1);
    });

    it.each([
        ['status=bogus', 'status'],
        ['page=0', 'page'],
        ['page=1.5', 'page'],
        ['page=abc', 'page'],
        [`q=${'x'.repeat(101)}`, 'q'],
    ])('answers 422 { message, errors } for %s', async (query, field) => {
        const admin = await adminClient();
        const res = await admin.get(`${ADMIN_EVENTS_URLS.list}?${query}`).expect(422);
        expect(res.body.message).toBe('Check the highlighted fields.');
        expect(typeof res.body.errors[field]).toBe('string');
    });

    it('does not send priceCentavos, remaining or the raw venue object', async () => {
        const admin = await adminClient();
        await insertEvent({ title: 'One' });
        const res = await admin.get(ADMIN_EVENTS_URLS.list).expect(200);
        const text = JSON.stringify(res.body);
        expect(text).not.toMatch(/priceCentavos|remaining|_id|passwordHash/);
        expect(res.body.items[0]).toMatchObject({ venue: expect.any(String), city: 'Parañaque' });
    });
});
