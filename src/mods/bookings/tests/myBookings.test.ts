import { describe, expect, it } from 'vitest';
import {
    BOOKINGS_URLS,
    DAY,
    HOUR,
    MIXED,
    PRIVATE_KEYS,
    allKeys,
    bookFor,
    customer,
    csrfAgent,
    adminClient,
    type MyPageBody,
} from './bookingReads.helpers.js';

const ago = (hours: number): Date => new Date(Date.now() - hours * HOUR);
const refs = (body: unknown): string[] => (body as MyPageBody).bookings.map((b) => b.ref);

describe('GET /bookings', () => {
    it('lists only my confirmed and cancelled bookings, newest first, never pending, failed or anyone else’s', async () => {
        const a = await customer('a@example.com');
        const b = await customer('b@example.com');
        const old = await bookFor(a, { createdAt: ago(30) });
        const cancelled = await bookFor(a, {
            status: 'cancelled',
            cancelledAt: ago(5),
            createdAt: ago(20),
        });
        const recent = await bookFor(a, { createdAt: ago(2) });
        await bookFor(a, { status: 'pending', createdAt: ago(1) });
        await bookFor(a, { status: 'failed', createdAt: ago(1) });
        await bookFor(b, { createdAt: ago(3) });

        const res = await a.client.get(BOOKINGS_URLS.list).expect(200);
        const body = res.body as MyPageBody;

        expect(refs(body)).toEqual([recent.ref, cancelled.ref, old.ref]);
        expect(body.bookings.map((x) => x.status)).toEqual(['confirmed', 'cancelled', 'confirmed']);
        expect(Object.keys(body).sort()).toEqual(
            ['bookings', 'page', 'pageSize', 'total', 'totalPages'].sort(),
        );
        expect(body).toMatchObject({ page: 1, pageSize: 50, total: 3, totalPages: 1 });
        const text = JSON.stringify(body);
        expect(text).not.toContain(b.userId);
    });

    it('never has a QR code, a secret or a private id in any row', async () => {
        const a = await customer('a@example.com');
        const booking = await bookFor(a);

        const res = await a.client.get(BOOKINGS_URLS.list).expect(200);

        const keys = allKeys(res.body);
        for (const field of PRIVATE_KEYS) expect(keys.has(field)).toBe(false);
        const text = JSON.stringify(res.body);
        expect(text).not.toContain('HHB1:');
        expect(text).not.toContain('K7M2QX');
        expect(refs(res.body)).toEqual([booking.ref]);
    });

    it('shows every tier line of a mixed order, with its type and line total', async () => {
        const a = await customer('a@example.com');
        await bookFor(a, MIXED);

        const row = ((await a.client.get(BOOKINGS_URLS.list).expect(200)).body as MyPageBody)
            .bookings[0];

        expect(row?.total).toBe(7500);
        expect(row?.items).toEqual([
            {
                tierId: 'ga',
                name: 'General Admission',
                type: 'ga',
                qty: 2,
                unitPrice: 1500,
                lineTotal: 3000,
                inclusions: [],
            },
            {
                tierId: 'vip',
                name: 'VIP',
                type: 'vip',
                qty: 1,
                unitPrice: 4500,
                lineTotal: 4500,
                inclusions: ['Lounge access', 'Meet and greet'],
            },
        ]);
    });

    it('pages with page and limit: page 2 of 5 at limit 2, then the total and page count', async () => {
        const a = await customer('a@example.com');
        const made = [];
        for (let i = 0; i < 5; i += 1) made.push(await bookFor(a, { createdAt: ago(10 - i) }));
        const newestFirst = made.map((m) => m.ref).reverse();

        const second = (await a.client.get(`${BOOKINGS_URLS.list}?page=2&limit=2`).expect(200))
            .body as MyPageBody;
        const last = (await a.client.get(`${BOOKINGS_URLS.list}?page=3&limit=2`).expect(200))
            .body as MyPageBody;

        expect(refs(second)).toEqual(newestFirst.slice(2, 4));
        expect(second).toMatchObject({ page: 2, pageSize: 2, total: 5, totalPages: 3 });
        expect(refs(last)).toEqual(newestFirst.slice(4));
    });

    it('answers an empty list with 200, and treats empty paging values as not set', async () => {
        const a = await customer('a@example.com');

        const body = (await a.client.get(`${BOOKINGS_URLS.list}?page=&limit=`).expect(200))
            .body as MyPageBody;

        expect(body).toEqual({ bookings: [], page: 1, pageSize: 50, total: 0, totalPages: 1 });
    });

    it('refuses paging values that are not whole numbers in range with 422 and field errors', async () => {
        const a = await customer('a@example.com');

        for (const [query, field] of [
            ['page=0', 'page'],
            ['page=abc', 'page'],
            ['limit=0', 'limit'],
            ['limit=101', 'limit'],
            ['limit=2.5', 'limit'],
        ] as const) {
            const res = await a.client.get(`${BOOKINGS_URLS.list}?${query}`);
            expect(res.status, query).toBe(422);
            expect(res.body.errors, query).toHaveProperty(field);
        }
    });

    it('gives an administrator only their own bookings here, not the global list', async () => {
        const admin = await adminClient();
        const a = await customer('a@example.com');
        await bookFor(a);

        const body = (await admin.get(BOOKINGS_URLS.list).expect(200)).body as MyPageBody;

        expect(body.bookings).toEqual([]);
    });

    it('is 401 without a session', async () => {
        const anon = await csrfAgent();

        const res = await anon.get(BOOKINGS_URLS.list);

        expect(res.status).toBe(401);
        expect(res.body).toEqual({ message: 'Sign in required.' });
    });

    it('has no date window: a booking from a year ago still lists', async () => {
        const a = await customer('a@example.com');
        const old = await bookFor(a, { createdAt: new Date(Date.now() - 365 * DAY) });

        const body = (await a.client.get(BOOKINGS_URLS.list).expect(200)).body;

        expect(refs(body)).toEqual([old.ref]);
    });
});
