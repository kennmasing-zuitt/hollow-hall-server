import mongoose from 'mongoose';
import { afterEach, describe, expect, it } from 'vitest';
import {
    atManila,
    newId,
    seedPaidBooking,
    useFakeClock,
    type FakeClock,
} from '../../../tests/fixtures/index.js';
import { gaLine, insertEventWithHeld } from '../../holds/tests/holds.helpers.js';
import {
    ADMIN_BOOKINGS_URLS,
    HOUR,
    MIXED,
    PRIVATE_KEYS,
    adminClient,
    allKeys,
    bookFor,
    collectionDocs,
    csrfAgent,
    customer,
    customerClient,
    snapshot,
    type AdminPageBody,
} from './bookingReads.helpers.js';

const L = ADMIN_BOOKINGS_URLS.list;
const refsOf = (body: unknown): string[] => (body as AdminPageBody).items.map((i) => i.ref);
let clock: FakeClock | undefined;
afterEach(() => {
    clock?.restore();
    clock = undefined;
});

describe('GET /admin/bookings', () => {
    it('is 403 for a customer and 401 without a session, on the list, the export and the detail', async () => {
        const cust = await customerClient();
        const anon = await csrfAgent();
        const urls = [L, ADMIN_BOOKINGS_URLS.export, ADMIN_BOOKINGS_URLS.byId('HHB-000000-0000')];

        for (const url of urls) {
            const forbidden = await cust.get(url);
            expect(forbidden.status, url).toBe(403);
            expect(forbidden.body, url).toEqual({ message: 'Administrators only.' });
            const signedOut = await anon.get(url);
            expect(signedOut.status, url).toBe(401);
            expect(signedOut.body, url).toEqual({ message: 'Sign in required.' });
        }
    });

    it('lists every customer’s bookings of every status, newest first, 12 a page, in the mock row shape', async () => {
        const admin = await adminClient();
        const a = await customer('a@example.com');
        const b = await customer('b@example.com');
        const one = await bookFor(a, { createdAt: new Date(Date.now() - 5 * HOUR), ...MIXED });
        const two = await bookFor(b, {
            status: 'pending',
            createdAt: new Date(Date.now() - 4 * HOUR),
        });
        const three = await bookFor(a, {
            status: 'failed',
            createdAt: new Date(Date.now() - 3 * HOUR),
        });

        const body = (await admin.get(`${L}?date=all`).expect(200)).body as AdminPageBody;

        expect(refsOf(body)).toEqual([three.ref, two.ref, one.ref]);
        expect(Object.keys(body).sort()).toEqual(
            ['allTotal', 'events', 'items', 'page', 'pageSize', 'total', 'totalPages'].sort(),
        );
        expect(body).toMatchObject({ page: 1, pageSize: 12, total: 3, totalPages: 1, allTotal: 3 });
        const row = body.items[2];
        expect(Object.keys(row ?? {}).sort()).toEqual(
            [
                'createdAt', 'email', 'event', 'items', 'name', 'payment', 'qty', 'ref', 'status',
                'tier', 'total',
            ].sort(),
        ); // prettier-ignore
        expect(Object.keys(row?.event ?? {}).sort()).toEqual(
            ['id', 'startsAt', 'title', 'venue'].sort(),
        );
        expect(row).toMatchObject({
            status: 'confirmed',
            name: one.name,
            email: one.email,
            qty: 3,
            total: 7500,
            tier: { name: 'General Admission', vip: false },
            payment: { method: 'GCash', ref: one.payment.ref },
        });
        expect(row?.items.map((l) => l.lineTotal)).toEqual([3000, 4500]);
        expect(row?.event.venue).toBe(one.event.venue.label);
    });

    it('never carries a QR code, a secret or a private id in any row', async () => {
        const admin = await adminClient();
        const a = await customer('a@example.com');
        await bookFor(a);

        const res = await admin.get(`${L}?date=all`).expect(200);

        const keys = allKeys(res.body);
        for (const field of PRIVATE_KEYS) expect(keys.has(field), field).toBe(false);
        expect(JSON.stringify(res.body)).not.toContain('HHB1:');
        expect(JSON.stringify(res.body)).not.toContain('K7M2QX');
    });

    it('filters by event, by status and by both; an unknown event is an empty page', async () => {
        const admin = await adminClient();
        const a = await customer('a@example.com');
        const x = snapshot(newId(), 'Beta Night');
        const y = snapshot(newId(), 'Alpha Night');
        const xc = await bookFor(a, { event: x });
        const xx = await bookFor(a, { event: x, status: 'cancelled' });
        const yc = await bookFor(a, { event: y });

        const byEvent = (await admin.get(`${L}?event=${String(x.id)}&date=all`).expect(200)).body;
        const byStatus = (await admin.get(`${L}?status=cancelled&date=all`).expect(200)).body;
        const both = (
            await admin.get(`${L}?event=${String(y.id)}&status=confirmed&date=all`).expect(200)
        ).body;
        const none = (await admin.get(`${L}?event=${String(newId())}&date=all`).expect(200))
            .body as AdminPageBody;

        expect(refsOf(byEvent).sort()).toEqual([xc.ref, xx.ref].sort());
        expect(refsOf(byStatus)).toEqual([xx.ref]);
        expect(refsOf(both)).toEqual([yc.ref]);
        expect(none).toMatchObject({ items: [], total: 0, totalPages: 1, allTotal: 3 });
    });

    it('lists the events that have a booking, by title, and the real count of every booking, whatever the filters say', async () => {
        const admin = await adminClient();
        const a = await customer('a@example.com');
        const x = snapshot(newId(), 'Beta Night');
        const y = snapshot(newId(), 'Alpha Night');
        await bookFor(a, { event: x });
        await bookFor(a, { event: x, status: 'pending' });
        await bookFor(a, { event: y, status: 'failed' });

        const body = (await admin.get(`${L}?status=failed&date=all`).expect(200))
            .body as AdminPageBody;

        expect(body.total).toBe(1);
        expect(body.allTotal).toBe(3);
        expect(body.events).toEqual([
            { id: String(y.id), title: 'Alpha Night' },
            { id: String(x.id), title: 'Beta Night' },
        ]);
    });

    it('has a real zero for an empty database: no demo rows, no fixed total', async () => {
        const admin = await adminClient();

        const body = (await admin.get(`${L}?date=all`).expect(200)).body as AdminPageBody;

        expect(body).toEqual({
            items: [],
            page: 1,
            pageSize: 12,
            total: 0,
            totalPages: 1,
            events: [],
            allTotal: 0,
        });
    });

    it('cuts the date filter at Manila midnight: 23:59 yesterday is out of today, 00:00 today is in', async () => {
        const admin = await adminClient();
        const a = await customer('a@example.com');
        clock = useFakeClock('2026-12-06T10:00');
        const at = async (local: string) => (await bookFor(a, { createdAt: atManila(local) })).ref;
        const refs = {
            tomorrow: await at('2026-12-07T00:00'), // not yet: `to` is excluded
            today: await at('2026-12-06T00:00'),
            yesterdayLate: await at('2026-12-05T23:59'),
            weekEdge: await at('2026-11-30T00:00'), // the 7th day, counting today
            beforeWeek: await at('2026-11-29T23:59'),
            monthEdge: await at('2026-11-07T00:00'), // the 30th day
            beforeMonth: await at('2026-11-06T23:59'),
        };
        const ask = async (date: string) =>
            refsOf((await admin.get(`${L}?date=${date}`).expect(200)).body).sort();

        expect(await ask('today')).toEqual([refs.today]);
        expect(await ask('7d')).toEqual([refs.today, refs.yesterdayLate, refs.weekEdge].sort());
        expect(await ask('30d')).toEqual(
            [refs.today, refs.yesterdayLate, refs.weekEdge, refs.beforeWeek, refs.monthEdge].sort(),
        );
        expect(await ask('all')).toEqual(Object.values(refs).sort());
        expect(await ask('')).toEqual(Object.values(refs).sort()); // no date means any time
    });

    it('pages 12 a page: 13 matches give page 2 one row; a page past the end gives the last page', async () => {
        const admin = await adminClient();
        const a = await customer('a@example.com');
        const made = [];
        for (let i = 0; i < 13; i += 1) {
            made.push(await bookFor(a, { createdAt: new Date(Date.now() - (30 - i) * HOUR) }));
        }
        const newestFirst = made.map((m) => m.ref).reverse();

        const first = (await admin.get(`${L}?date=all&page=1`).expect(200)).body as AdminPageBody;
        const second = (await admin.get(`${L}?date=all&page=2`).expect(200)).body as AdminPageBody;
        const past = (await admin.get(`${L}?date=all&page=9`).expect(200)).body as AdminPageBody;

        expect(first.items).toHaveLength(12);
        expect(refsOf(first)).toEqual(newestFirst.slice(0, 12));
        expect(refsOf(second)).toEqual(newestFirst.slice(12));
        expect(first).toMatchObject({ total: 13, totalPages: 2, allTotal: 13 });
        expect(second).toMatchObject({ page: 2, total: 13 });
        expect(past).toMatchObject({ page: 2, items: second.items });
    });

    it('treats empty filters as not set and ignores the client’s search text', async () => {
        const admin = await adminClient();
        const a = await customer('a@example.com');
        await bookFor(a);

        const body = (await admin.get(`${L}?q=nobody&event=&status=&date=&page=`).expect(200))
            .body as AdminPageBody;

        expect(body.total).toBe(1);
    });

    it('refuses a bad status, date, event or page with 422 and the field in errors', async () => {
        const admin = await adminClient();

        for (const [query, field] of [
            ['status=nope', 'status'],
            ['status=message', 'status'], // the client's reply chips are not booking statuses
            ['date=yesterday', 'date'],
            ['event=not-an-id', 'event'],
            ['event=$ne', 'event'],
            ['page=0', 'page'],
            ['page=abc', 'page'],
        ] as const) {
            const res = await admin.get(`${L}?${query}`);
            expect(res.status, query).toBe(422);
            expect(res.body.errors, query).toHaveProperty(field);
        }
    });

    it('never passes a filter operator to the database: `status[$ne]` is just an unknown key', async () => {
        const admin = await adminClient();
        const a = await customer('a@example.com');
        await bookFor(a);
        await bookFor(a, { status: 'pending' });

        const res = await admin.get(`${L}?status[$ne]=confirmed&date=all`).expect(200);

        // an operator would have hidden the confirmed booking; it is not read at all
        expect((res.body as AdminPageBody).total).toBe(2);
    });
});

describe('GET /admin/bookings/:id', () => {
    it('gives any customer’s booking with every line, the payment and refund summary, and no QR code', async () => {
        const admin = await adminClient();
        const a = await customer('a@example.com');
        const booking = await bookFor(a, MIXED);

        const res = await admin.get(ADMIN_BOOKINGS_URLS.byId(booking.ref)).expect(200);
        const body = (res.body as { booking: Record<string, unknown> }).booking;

        expect(Object.keys(res.body)).toEqual(['booking']);
        expect(body).toMatchObject({ ref: booking.ref, qty: 3, total: 7500, refund: null });
        expect((body.items as unknown[]).length).toBe(2);
        expect(body).toHaveProperty('serverNow');
        expect(body).toHaveProperty('cancelUntil');
        expect(body).not.toHaveProperty('qrCode');
        const text = JSON.stringify(res.body);
        expect(text).not.toContain('HHB1:');
        expect(text).not.toContain('K7M2QX');
        expect(allKeys(res.body).has('qrSecret')).toBe(false);
    });

    it('is 404 "Booking not found." for an unknown or malformed reference', async () => {
        const admin = await adminClient();

        for (const ref of ['HHB-000000-0000', 'not-a-ref', 'export2']) {
            const res = await admin.get(ADMIN_BOOKINGS_URLS.byId(ref));
            expect(res.status, ref).toBe(404);
            expect(res.body, ref).toEqual({ message: 'Booking not found.' });
        }
    });
});

describe('statechart rules 1 and 2: reads do not write', () => {
    it('leaves events (stock), holds and bookings exactly as they were after every booking read and the export', async () => {
        const admin = await adminClient();
        const paid = await seedPaidBooking({ qty: 2 });
        const cancelled = await seedPaidBooking({ qty: 1, cancelled: true });
        await insertEventWithHeld([gaLine(2)]);
        const a = await customer('a@example.com');
        const own = await bookFor(a);
        const before = await Promise.all(
            ['events', 'holds', 'bookings', 'payments', 'counters'].map(collectionDocs),
        );
        const mine = await customer('reader@example.com');

        const urls = [
            ADMIN_BOOKINGS_URLS.list,
            `${L}?date=all&status=confirmed`,
            ADMIN_BOOKINGS_URLS.export,
            ADMIN_BOOKINGS_URLS.byId(paid.booking.ref),
            ADMIN_BOOKINGS_URLS.byId(cancelled.booking.ref),
        ];
        for (const url of urls) await admin.get(url).expect(200);
        await a.client.get(`/api/v1/bookings`).expect(200);
        await a.client.get(`/api/v1/bookings/${own.ref}`).expect(200);
        await mine.client.get(`/api/v1/bookings/${own.ref}`).expect(404);

        const after = await Promise.all(
            ['events', 'holds', 'bookings', 'payments', 'counters'].map(collectionDocs),
        );
        expect(after).toEqual(before);
        expect(mongoose.connection.readyState).toBe(1);
    });
});
