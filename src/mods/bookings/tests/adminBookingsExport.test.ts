import mongoose from 'mongoose';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../core/loaders/app.js';
import type { AppModule } from '../../../shared/shared.types.js';
import {
    atManila,
    buildBooking,
    newId,
    useFakeClock,
    type FakeClock,
} from '../../../tests/fixtures/index.js';
import { signedInClient } from '../../auth/tests/auth.helpers.js';
import { modsWithTestAuth } from '../../auth/tests/testAuth.module.js';
import { createAdminBookingsRouter } from '../rest/v1/admin-bookings.routes.js';
import { ADMIN_BOOKINGS_BASE } from '../rest/v1/adminPaths.js';
import { CSV_COLUMNS } from '../rest/v1/dto/bookingsCsv.js';
import {
    ADMIN_BOOKINGS_URLS,
    HOUR,
    MIXED,
    adminClient,
    bookFor,
    csrfAgent,
    customer,
    customerClient,
    parseCsv,
    snapshot,
    type AdminPageBody,
} from './bookingReads.helpers.js';

const X = ADMIN_BOOKINGS_URLS.export;
let clock: FakeClock | undefined;
afterEach(() => {
    clock?.restore();
    clock = undefined;
});

const text = (res: { text: string }): string => res.text;
const dataRows = (csv: string): string[][] => parseCsv(csv).slice(1);

describe('GET /admin/bookings/export', () => {
    it('sends CSV text as an attachment named for the Manila day, with the 12 columns in order', async () => {
        const admin = await adminClient();
        const a = await customer('a@example.com');
        await bookFor(a);
        // 01:00 on 7 December in Manila is still 6 December in UTC: the name uses the Manila day
        clock = useFakeClock('2026-12-07T01:00');

        const res = await admin.get(X).expect(200);

        expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
        expect(res.headers['content-disposition']).toBe(
            'attachment; filename="hollow-hall-bookings-2026-12-07.csv"',
        );
        expect(res.headers['cache-control']).toBe('no-store');
        expect(parseCsv(text(res))[0]).toEqual([...CSV_COLUMNS]);
        expect(CSV_COLUMNS).toHaveLength(12);
        expect(text(res).startsWith(`${CSV_COLUMNS.join(',')}\r\n`)).toBe(true);
        expect(text(res).endsWith('\r\n')).toBe(true);
    });

    it('writes one row per booking line: the booking total only on the first, the line total from unit price × qty', async () => {
        const admin = await adminClient();
        const a = await customer('a@example.com');
        const startsAt = atManila('2026-12-20T20:00');
        const booking = await bookFor(a, {
            ...MIXED,
            name: 'Ana Reyes',
            email: 'ana@example.com',
            event: snapshot(newId(), 'Hollow Hall Live', startsAt),
            createdAt: atManila('2026-12-06T14:05'),
        });
        const single = await bookFor(a, {
            createdAt: atManila('2026-12-06T09:30'),
            status: 'cancelled',
        });

        const rows = dataRows(text(await admin.get(X).expect(200)));

        expect(rows).toEqual([
            [booking.ref, 'Ana Reyes', 'ana@example.com', 'Hollow Hall Live', '2026-12-20 20:00', 'General Admission', '2', '1500', '3000', '7500', 'Confirmed', '2026-12-06 14:05'],
            [booking.ref, 'Ana Reyes', 'ana@example.com', 'Hollow Hall Live', '2026-12-20 20:00', 'VIP', '1', '4500', '4500', '', 'Confirmed', '2026-12-06 14:05'],
            [single.ref, single.name, single.email, single.event.title, expect.any(String), 'General Admission', '2', '1500', '3000', '3000', 'Cancelled', '2026-12-06 09:30'],
        ]); // prettier-ignore
    });

    it('shows centavos of a fractional price with two decimals, and whole pesos without', async () => {
        const admin = await adminClient();
        const a = await customer('a@example.com');
        await bookFor(a, {
            items: [
                {
                    tierId: 'ga',
                    name: 'GA',
                    type: 'ga',
                    qty: 3,
                    unitPriceCentavos: 12_345,
                    inclusions: [],
                },
            ],
            qty: 3,
            totalCentavos: 37_035,
        });

        const [row] = dataRows(text(await admin.get(X).expect(200)));

        expect(row?.slice(6, 10)).toEqual(['3', '123.45', '370.35', '370.35']);
    });

    it('exports every match, not the page: 130 bookings (past the 12-row page and the cursor batch) and the same set the list counts', async () => {
        const admin = await adminClient();
        const a = await customer('a@example.com');
        const bookings = Array.from({ length: 130 }, (_, i) =>
            buildBooking({
                userId: a.id,
                createdAt: new Date(Date.now() - (200 - i) * HOUR),
                status: i % 5 === 0 ? 'cancelled' : 'confirmed',
            }),
        );
        await mongoose.connection
            .collection('bookings')
            .insertMany(bookings.map((b) => ({ ...b })));

        const list = (
            await admin.get(`${ADMIN_BOOKINGS_URLS.list}?date=all&status=confirmed`).expect(200)
        ).body as AdminPageBody;
        const all = dataRows(text(await admin.get(`${X}?date=all`).expect(200)));
        const confirmed = dataRows(
            text(await admin.get(`${X}?date=all&status=confirmed`).expect(200)),
        );

        expect(list.total).toBe(104);
        expect(new Set(all.map((r) => r[0])).size).toBe(130);
        expect(confirmed).toHaveLength(104);
        expect(new Set(confirmed.map((r) => r[0])).size).toBe(list.total);
        // newest first, like the list
        expect(all[0]?.[0]).toBe(bookings[129]?.ref);
        expect(all[129]?.[0]).toBe(bookings[0]?.ref);
    });

    it('uses the same event, status and date filters as the list', async () => {
        const admin = await adminClient();
        const a = await customer('a@example.com');
        const x = snapshot(newId(), 'Beta Night');
        const old = await bookFor(a, { event: x, createdAt: atManila('2020-01-01T10:00') });
        await bookFor(a, { event: snapshot(newId(), 'Other') });
        await bookFor(a, { event: x, status: 'pending' });

        const byEvent = dataRows(
            text(
                await admin.get(`${X}?event=${String(x.id)}&status=confirmed&date=all`).expect(200),
            ),
        );
        const byDate = dataRows(
            text(await admin.get(`${X}?event=${String(x.id)}&date=today`).expect(200)),
        );

        expect(byEvent.map((r) => r[0])).toEqual([old.ref]);
        expect(byDate.map((r) => r[1])).toEqual(['Ana Reyes']); // only today's pending one
        expect(byDate.map((r) => r[10])).toEqual(['Pending']);
    });

    it('is the header row alone when nothing matches', async () => {
        const admin = await adminClient();

        const res = await admin.get(X).expect(200);

        expect(text(res)).toBe(`${CSV_COLUMNS.join(',')}\r\n`);
    });

    it('escapes a comma, a quote and a line break in a cell, and reads back as the original text', async () => {
        const admin = await adminClient();
        const a = await customer('a@example.com');
        const name = 'Reyes, "Ana"\nJr';
        await bookFor(a, { name, event: snapshot(newId(), 'Rock, Paper "Scissors"') });

        const csv = text(await admin.get(X).expect(200));
        const [row] = dataRows(csv);

        expect(csv).toContain('"Reyes, ""Ana""\nJr"');
        expect(row?.[1]).toBe(name);
        expect(row?.[3]).toBe('Rock, Paper "Scissors"');
        expect(row).toHaveLength(12);
    });

    it('neutralises a spreadsheet formula: a cell that starts with = + - @ gets a leading quote mark', async () => {
        const admin = await adminClient();
        const a = await customer('a@example.com');
        const names = ['=HYPERLINK("http://evil.example","x")', '+1+1', '-2+3', '@SUM(A1)'];
        for (const name of names) await bookFor(a, { name });
        await bookFor(a, {
            name: 'Safe Name',
            email: 'ok@example.com',
            event: snapshot(newId(), '=cmd|calc'),
        });

        const rows = dataRows(text(await admin.get(X).expect(200)));

        const byName = rows.map((r) => r[1]);
        for (const name of names) expect(byName).toContain(`'${name}`);
        const safe = rows.find((r) => r[1] === 'Safe Name');
        expect(safe?.[2]).toBe('ok@example.com'); // an e-mail is not changed
        expect(safe?.[3]).toBe("'=cmd|calc");
        for (const row of rows) {
            for (const cellText of row) expect(/^[=+\-@\t\r]/.test(cellText)).toBe(false);
        }
    });

    it('has no QR secret, QR text, user id, payment id or refund key anywhere in the file', async () => {
        const admin = await adminClient();
        const a = await customer('a@example.com');
        const booking = await bookFor(a, {
            status: 'cancelled',
            refund: {
                status: 'pending',
                amountCentavos: 300_000,
                reason: 'buyer_cancel',
                updatedAt: new Date(),
                attempts: 1,
                paymentId: newId(),
                idempotencyKey: 'refund-key-secret-64',
                providerRefundId: 're_secret_64',
            } as never,
        });

        const csv = text(await admin.get(X).expect(200));

        for (const hidden of [
            'K7M2QX', 'HHB1:', String(a.id), String(booking.paymentId), String(booking.holdId),
            'refund-key-secret-64', 're_secret_64',
        ]) expect(csv, hidden).not.toContain(hidden); // prettier-ignore
    });

    it('refuses a set above the bound with 422 and a normal JSON error, before any CSV is sent', async () => {
        const limited: AppModule = {
            name: 'admin-bookings',
            basePath: ADMIN_BOOKINGS_BASE,
            routers: { v1: createAdminBookingsRouter({ exportMax: 3 }) },
        };
        const app = createApp({
            mods: [...modsWithTestAuth.filter((m) => m.name !== 'admin-bookings'), limited],
        });
        const { client } = await signedInClient({ admin: true, email: 'admin@example.com', app });
        const a = await customer('a@example.com');
        for (let i = 0; i < 4; i += 1) await bookFor(a);

        const over = await client.get(X);
        const narrowed = await client.get(`${X}?status=pending`);
        await bookFor(a, { status: 'pending' });
        const fits = await client.get(`${X}?status=pending`);

        expect(over.status).toBe(422);
        expect(over.headers['content-type']).toMatch(/json/);
        expect(over.headers['content-disposition']).toBeUndefined();
        expect(over.body.message).toBe('Too many bookings to export. Narrow the filters.');
        expect(narrowed.status).toBe(200);
        expect(fits.status).toBe(200);
        expect(dataRows(text(fits))).toHaveLength(1);
    });

    it('is 403 for a customer, 401 without a session, 422 for a bad filter (no CSV, a JSON error)', async () => {
        const cust = await customerClient();
        const anon = await csrfAgent();
        const admin = await adminClient();

        expect((await cust.get(X)).status).toBe(403);
        expect((await anon.get(X)).status).toBe(401);
        for (const query of ['status=nope', 'date=never', 'event=zzz']) {
            const res = await admin.get(`${X}?${query}`);
            expect(res.status, query).toBe(422);
            expect(res.headers['content-type'], query).toMatch(/json/);
            expect(res.headers['content-disposition'], query).toBeUndefined();
        }
    });

    it('ignores the page and the search text (the export has no page)', async () => {
        const admin = await adminClient();
        const a = await customer('a@example.com');
        for (let i = 0; i < 14; i += 1) await bookFor(a);

        const rows = dataRows(text(await admin.get(`${X}?page=2&q=nobody`).expect(200)));

        expect(rows).toHaveLength(14);
    });
});
