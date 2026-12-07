// verify-hh flow `bookings` (EBS-64): the customer and admin booking reads and the CSV export, with
// the fake payment provider (PAYMENT_PROVIDER=fake; it charges nobody). Seeds the fixed events plus
// `Verify Holds`, empties holds, payments, bookings and counters of the verify database, signs in
// two customers, an admin and a visitor, and makes six REAL paid bookings through the API (hold,
// card payment with tok_test_ok_*, read the payment): one single line, one mixed order (2 GA and
// 1 VIP) and one for the second customer. Three of the first customer's bookings are then written
// into the verify database in the state a step needs (cancelled with a refund, a late payment kept
// as `failed` with its refund, a `pending` one), because no route makes those yet (EBS-66, EBS-67)
// and the fake provider lives in the server process. One booking is dated 40 days back for the date
// filter. Every read is checked, none may change data, and the server log may not hold a QR secret,
// the QR text, the buyer's e-mail, a cookie or a CSRF token. The last step removes everything it
// made, because other flows check that no hold, payment or booking exists.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EVENT_IDS, buildHoldsEvent } from '../fixtures/events.mjs';
import { seedEvents } from './events.mjs';
import { resetPaymentData } from './payments.mjs';

const MINE = '/api/v1/bookings';
const MINE_V2 = '/api/v2/bookings';
const ADMIN = '/api/v1/admin/bookings';
const ADMIN_V2 = '/api/v2/admin/bookings';
const R_MINE = 'GET /api/v1/bookings';
const R_MINE_ID = 'GET /api/v1/bookings/:id';
const R_ADMIN = 'GET /api/v1/admin/bookings';
const R_EXPORT = 'GET /api/v1/admin/bookings/export';
const R_ADMIN_ID = 'GET /api/v1/admin/bookings/:id';
const H = EVENT_IDS.holds;
const OK = { method: 'card', token: 'tok_test_ok_bookings' };
const NOT_FOUND = { message: 'Booking not found.' };
const HEADER =
    'Booking,Buyer name,Buyer email,Event,Event date (PHT),Tier,Qty,Unit price (PHP),Line total (PHP),Booking total (PHP),Status,Booked at (PHT)';
const QR = /^HHB1:HHB-\d{6}-\d{4,}\.[2-9A-HJKMNP-TV-Z]{6}$/;
const PRIVATE = /qrSecret|qrCode|HHB1:|userId|holdId|paymentId|"_id"/;
const DAY = 24 * 60 * 60 * 1000;

const keys = (b) =>
    Object.keys(b ?? {})
        .sort()
        .join();
const refsOf = (b) => (b?.items ?? b?.bookings ?? []).map((r) => r.ref);

// RFC 4180 reader: quoted cells may hold commas, quotes and line breaks
function parseCsv(text) {
    const rows = [];
    let row = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (quoted) {
            if (ch === '"' && text[i + 1] === '"') {
                cell += '"';
                i++;
            } else if (ch === '"') {
                quoted = false;
            } else {
                cell += ch;
            }
        } else if (ch === '"') {
            quoted = true;
        } else if (ch === ',') {
            row.push(cell);
            cell = '';
        } else if (ch === '\r' && text[i + 1] === '\n') {
            row.push(cell);
            rows.push(row);
            row = [];
            cell = '';
            i++;
        } else {
            cell += ch;
        }
    }
    return rows;
}

export function bookingsFlow({ withVerifyDb, signInAs, Browser, rootDir }) {
    const step = (name, route, request, status, check) => ({ name, route, request, status, check });
    const get = (name, route, path, status, check, browser = 'cust') =>
        step(name, route, (ctx) => ['GET', typeof path === 'function' ? path(ctx) : path, undefined, {}, { browser }], status, check); // prettier-ignore
    // A real purchase: hold, card payment, read the payment (the confirmed booking is made there)
    const buy = (name, key, who, lines) => ({
        name,
        custom: async (ctx) => {
            const hold = await ctx[who].request('POST', '/api/v1/holds', { eventId: H, lines });
            const paying = await ctx[who].request('POST', `/api/v1/holds/${hold.body?.hold?.id}/payments`, OK); // prettier-ignore
            const paid = await ctx[who].request('GET', `/api/v1/payments/${paying.body?.payment?.id}`); // prettier-ignore
            ctx[key] = paid.body?.payment?.bookingRef;
            return {
                ok: hold.status === 201 && paying.status === 201 && paid.status === 200 &&
                    paid.body?.payment?.status === 'succeeded' && /^HHB-\d{6}-\d{4,}$/.test(ctx[key] ?? ''),
                detail: `hold ${hold.status}, payment ${paying.status}, read ${paid.status}`,
            };
        },
    }); // prettier-ignore
    const GA1 = [{ tierId: 'ga', qty: 1 }];
    const edit = (name, key, change) => ({
        name,
        custom: async (ctx) => {
            await withVerifyDb(async (db) => {
                if (db.databaseName !== 'hollow-hall-verify') throw new Error('Not the verify database.'); // prettier-ignore
                const booking = await db.collection('bookings').findOne({ ref: ctx[key] });
                const payment = await db.collection('payments').findOne({ _id: booking.paymentId });
                await db.collection('bookings').updateOne({ ref: ctx[key] }, change(payment));
            });
            return { ok: true };
        },
    }); // prettier-ignore
    const stored = (ctx, key) =>
        withVerifyDb((db) => db.collection('bookings').findOne({ ref: ctx[key] }));
    // Every collection a read could touch, as one text
    const everything = () =>
        withVerifyDb(
            async (db) =>
            JSON.stringify(await Promise.all(['events', 'holds', 'bookings', 'payments', 'counters'].map((n) => db.collection(n).find().sort({ _id: 1 }).toArray()))), // prettier-ignore
        );
    const isRow = (r) =>
        keys(r) === 'createdAt,email,event,items,name,payment,qty,ref,status,tier,total' &&
        keys(r.event) === 'id,startsAt,title,venue' && keys(r.tier) === 'name,vip' &&
        keys(r.payment) === 'method,ref,verifiedAt' && r.items.every((l) => typeof l.lineTotal === 'number' && ['ga', 'vip'].includes(l.type)); // prettier-ignore
    const PAGE = 'allTotal,events,items,page,pageSize,total,totalPages';
    const csvRows = (body) => parseCsv(body).slice(1);

    return {
        about: 'Booking reads and CSV export with the fake provider: my bookings (confirmed + cancelled only, newest first, no QR code in rows, 401), my booking (owner gets HHB1:<ref>.<secret> only when confirmed, 404 for another customer, an admin who does not own it, an unknown or a malformed reference), admin list (12 a page, event / status / date filters, real allTotal and events, 422 bad filters, 403, 401), admin detail (all lines, refund summary, no QR code, 404), CSV export (12 columns, one row per line, booking total on the first line only, same filters, no secret), v2 twins, no read changes data, no secret in the server log',
        steps: [
            {
                name: 'seed the verify database (21 events + Verify Holds), empty holds, payments and bookings, sign in two customers and an admin',
                custom: async (ctx) => {
                    await withVerifyDb(async (db) => {
                        await seedEvents(db);
                        await resetPaymentData(db);
                        await db.collection('events').insertOne(buildHoldsEvent());
                    });
                    ctx.cust = new Browser(ctx.browser.origin);
                    ctx.cust2 = new Browser(ctx.browser.origin);
                    ctx.admin = new Browser(ctx.browser.origin);
                    ctx.anon = new Browser(ctx.browser.origin);
                    await signInAs(ctx.cust, 'verify-cust@example.com');
                    await signInAs(ctx.cust2, 'verify-other@example.com');
                    await signInAs(ctx.admin, 'verify-admin@example.com', { admin: true });
                    return { ok: Boolean(ctx.cust.sid && ctx.cust2.sid && ctx.admin.sid) };
                },
            },

            // ----- nothing booked yet: real zeros, no demo rows
            get('my bookings, none yet: 200, empty list', R_MINE, MINE, 200, (b) =>
                keys(b) === 'bookings,page,pageSize,total,totalPages' && b.bookings.length === 0 &&
                b.total === 0 && b.totalPages === 1 && b.pageSize === 50), // prettier-ignore
            get('admin list, none yet: 200, no rows, allTotal 0, no events', R_ADMIN, `${ADMIN}?date=all`, 200, (b) =>
                keys(b) === PAGE && b.items.length === 0 && b.total === 0 && b.allTotal === 0 && b.events.length === 0 && b.pageSize === 12, 'admin'), // prettier-ignore
            get('export, none yet: 200, the header row alone', R_EXPORT, `${ADMIN}/export?date=all`, 200, (b, _c, res) =>
                b === `${HEADER}\r\n` && res.headers.get('content-type') === 'text/csv; charset=utf-8', 'admin'), // prettier-ignore

            // ----- six real purchases, then three written into the states no route makes yet
            buy('buy 1: a real paid booking (GA x1) for the first customer', 'b1', 'cust', GA1),
            buy('buy 2: a mixed order (GA x2 + VIP x1) for the first customer', 'b2', 'cust', [{ tierId: 'ga', qty: 2 }, { tierId: 'vip', qty: 1 }]), // prettier-ignore
            buy('buy 3: a booking to cancel', 'b3', 'cust', GA1),
            buy('buy 4: a booking for the late payment', 'b4', 'cust', GA1),
            buy('buy 5: a booking to leave pending', 'b5', 'cust', GA1),
            buy('buy 6: a real paid booking for the second customer', 'b6', 'cust2', GA1),
            edit('booking 1 was made 40 days ago (for the date filter)', 'b1', () => ({ $set: { createdAt: new Date(Date.now() - 40 * DAY) } })), // prettier-ignore
            edit('booking 3: cancelled, its full refund pending', 'b3', (p) => ({ $set: { status: 'cancelled', cancelledAt: new Date(), refund: { status: 'pending', amountCentavos: p.amountCentavos, reason: 'buyer_cancel', updatedAt: new Date(), attempts: 1, paymentId: p._id, idempotencyKey: `refund-${p.ref}-1` } } })), // prettier-ignore
            edit('booking 4: a late payment kept as failed, its refund pending (no ticket code)', 'b4', (p) => ({ $set: { status: 'failed', refund: { status: 'pending', amountCentavos: p.amountCentavos, reason: 'late_payment', updatedAt: new Date(), attempts: 0, paymentId: p._id } }, $unset: { qrSecret: '', confirmedAt: '', confirmationEmail: '' } })), // prettier-ignore
            edit('booking 5: pending (no ticket code yet)', 'b5', () => ({ $set: { status: 'pending' }, $unset: { qrSecret: '', confirmedAt: '', confirmationEmail: '' } })), // prettier-ignore
            {
                name: 'keep what the stored data looks like before the reads, and the secrets that must stay out of every list, file and log',
                custom: async (ctx) => {
                    ctx.before = await everything();
                    const docs = await withVerifyDb((db) => db.collection('bookings').find({}, { projection: { qrSecret: 1 } }).toArray()); // prettier-ignore
                    ctx.secrets = docs.map((d) => d.qrSecret).filter(Boolean);
                    return { ok: ctx.secrets.length === 4 && ctx.secrets.every((s) => /^[2-9A-HJKMNP-TV-Z]{6}$/.test(s)) }; // prettier-ignore
                },
            },

            // ----- GET /bookings
            get('my bookings: only mine, confirmed and cancelled, newest first (3, 2, 1); no pending, failed or the other customer’s', R_MINE, MINE, 200, (b, ctx) =>
                keys(b) === 'bookings,page,pageSize,total,totalPages' && b.total === 3 && b.page === 1 &&
                refsOf(b).join() === [ctx.b3, ctx.b2, ctx.b1].join() &&
                b.bookings.map((x) => x.status).join() === 'cancelled,confirmed,confirmed' &&
                !PRIVATE.test(JSON.stringify(b)) && !('qrCode' in b.bookings[0])), // prettier-ignore
            get('my bookings: the mixed order shows both lines with type and line total', R_MINE, MINE, 200, (b, ctx) => {
                const row = b.bookings.find((x) => x.ref === ctx.b2);
                return row.total === 7500 && row.qty === 3 && row.items.length === 2 &&
                    JSON.stringify(row.items.map((l) => [l.tierId, l.type, l.qty, l.unitPrice, l.lineTotal])) === JSON.stringify([['ga', 'ga', 2, 1500, 3000], ['vip', 'vip', 1, 4500, 4500]]); // prettier-ignore
            }), // prettier-ignore
            get('my bookings, page 2 at limit 2: the third one', R_MINE, `${MINE}?page=2&limit=2`, 200, (b, ctx) =>
                refsOf(b).join() === ctx.b1 && b.page === 2 && b.pageSize === 2 && b.total === 3 && b.totalPages === 2), // prettier-ignore
            get('my bookings, the second customer: only theirs', R_MINE, MINE, 200, (b, ctx) => refsOf(b).join() === ctx.b6, 'cust2'), // prettier-ignore
            get('my bookings, limit=101: 422 errors.limit', R_MINE, `${MINE}?limit=101`, 422, (b) => typeof b?.errors?.limit === 'string'), // prettier-ignore
            get(
                'my bookings with no session: 401',
                R_MINE,
                MINE,
                401,
                (b) => b?.message === 'Sign in required.',
                'anon',
            ),
            get(
                'my bookings, v2 twin: 200',
                'GET /api/v2/bookings',
                MINE_V2,
                200,
                (b) => b.total === 3,
            ),

            // ----- GET /bookings/:id
            get('my booking 1 (confirmed): the owner gets the QR text', R_MINE_ID, (ctx) => `${MINE}/${ctx.b1}`, 200, (b, ctx) =>
                keys(b) === 'booking' && b.booking.status === 'confirmed' && QR.test(b.booking.qrCode ?? '') &&
                b.booking.qrCode.startsWith(`HHB1:${ctx.b1}.`) && b.booking.cancellable === true &&
                typeof b.booking.serverNow === 'string' && typeof b.booking.cancelUntil === 'string' && !('qrSecret' in b.booking)), // prettier-ignore
            {
                name: 'the QR text is the stored secret of booking 1, and no other booking’s',
                custom: async (ctx) => {
                    const doc = await stored(ctx, 'b1');
                    const res = await ctx.cust.request('GET', `${MINE}/${ctx.b1}`);
                    return { ok: res.body.booking.qrCode === `HHB1:${ctx.b1}.${doc.qrSecret}` };
                },
            },
            get('my booking 2 (the mixed order): both lines, line totals 3000 and 4500, a QR text', R_MINE_ID, (ctx) => `${MINE}/${ctx.b2}`, 200, (b) =>
                b.booking.items.length === 2 && b.booking.items[0].lineTotal === 3000 && b.booking.items[1].lineTotal === 4500 &&
                b.booking.items[1].type === 'vip' && b.booking.total === 7500 && QR.test(b.booking.qrCode)), // prettier-ignore
            get('my booking 3 (cancelled): refund summary, no QR text', R_MINE_ID, (ctx) => `${MINE}/${ctx.b3}`, 200, (b) =>
                b.booking.status === 'cancelled' && !('qrCode' in b.booking) && b.booking.refund.status === 'pending' &&
                b.booking.refund.amount === 1500 && b.booking.refund.reason === 'buyer_cancel' &&
                !/idempotency|providerRefundId|paymentId/.test(JSON.stringify(b))), // prettier-ignore
            get('my booking 4 (late payment, failed): its refund, no QR text, and not in my list', R_MINE_ID, (ctx) => `${MINE}/${ctx.b4}`, 200, (b) =>
                b.booking.status === 'failed' && !('qrCode' in b.booking) && b.booking.refund.reason === 'late_payment' && b.booking.refund.amount === 1500), // prettier-ignore
            get('my booking 5 (pending): addressable, no QR text', R_MINE_ID, (ctx) => `${MINE}/${ctx.b5}`, 200, (b) =>
                b.booking.status === 'pending' && !('qrCode' in b.booking) && b.booking.refund === null), // prettier-ignore
            get('another customer’s booking: 404 Booking not found.', R_MINE_ID, (ctx) => `${MINE}/${ctx.b1}`, 404, (b) => keys(b) === 'message' && b.message === NOT_FOUND.message, 'cust2'), // prettier-ignore
            get('an administrator who does not own it: 404, no QR text', R_MINE_ID, (ctx) => `${MINE}/${ctx.b1}`, 404, (b) => b.message === NOT_FOUND.message, 'admin'), // prettier-ignore
            get(
                'an unknown reference: 404',
                R_MINE_ID,
                `${MINE}/HHB-000000-0000`,
                404,
                (b) => b.message === NOT_FOUND.message,
            ),
            get(
                'a malformed reference: 404 (no 422)',
                R_MINE_ID,
                `${MINE}/not-a-ref`,
                404,
                (b) => b.message === NOT_FOUND.message,
            ),
            get('my booking with no session: 401', R_MINE_ID, (ctx) => `${MINE}/${ctx.b1}`, 401, (b) => b?.message === 'Sign in required.', 'anon'), // prettier-ignore
            get(
                'my booking, v2 twin: 200',
                'GET /api/v2/bookings/:id',
                (ctx) => `${MINE_V2}/${ctx.b1}`,
                200,
                (b) => QR.test(b.booking.qrCode),
            ),

            // ----- GET /admin/bookings
            get('admin list, any time: all six, newest first, with real allTotal and the event', R_ADMIN, `${ADMIN}?date=all`, 200, (b, ctx) =>
                keys(b) === PAGE && b.total === 6 && b.allTotal === 6 && b.pageSize === 12 && b.totalPages === 1 &&
                refsOf(b).join() === [ctx.b6, ctx.b5, ctx.b4, ctx.b3, ctx.b2, ctx.b1].join() && b.items.every(isRow) &&
                JSON.stringify(b.events) === JSON.stringify([{ id: H, title: 'Verify Holds' }]) &&
                !PRIVATE.test(JSON.stringify(b)) && b.items[5].items[0].lineTotal === 1500 && b.items[4].items.length === 2, 'admin'), // prettier-ignore
            get('admin list, status=confirmed: 6, 2, 1; allTotal still 6', R_ADMIN, `${ADMIN}?status=confirmed&date=all&page=1`, 200, (b, ctx) =>
                refsOf(b).join() === [ctx.b6, ctx.b2, ctx.b1].join() && b.total === 3 && b.allTotal === 6, 'admin'), // prettier-ignore
            get('admin list, status=failed: the late payment', R_ADMIN, `${ADMIN}?status=failed&date=all`, 200, (b, ctx) => refsOf(b).join() === ctx.b4, 'admin'), // prettier-ignore
            get('admin list, status=pending: booking 5', R_ADMIN, `${ADMIN}?status=pending&date=all`, 200, (b, ctx) => refsOf(b).join() === ctx.b5, 'admin'), // prettier-ignore
            get('admin list, status=cancelled: booking 3', R_ADMIN, `${ADMIN}?status=cancelled&date=all`, 200, (b, ctx) => refsOf(b).join() === ctx.b3, 'admin'), // prettier-ignore
            get('admin list, date=30d: booking 1 (40 days ago) is out', R_ADMIN, `${ADMIN}?date=30d`, 200, (b, ctx) => b.total === 5 && !refsOf(b).includes(ctx.b1), 'admin'), // prettier-ignore
            get('admin list, date=today: the five made today', R_ADMIN, `${ADMIN}?date=today`, 200, (b, ctx) => b.total === 5 && !refsOf(b).includes(ctx.b1), 'admin'), // prettier-ignore
            get(
                'admin list, the event filter: all six',
                R_ADMIN,
                `${ADMIN}?event=${H}&date=all`,
                200,
                (b) => b.total === 6,
                'admin',
            ),
            get('admin list, an event with no booking: empty page, allTotal 6', R_ADMIN, `${ADMIN}?event=${'a'.repeat(24)}&date=all`, 200, (b) => b.total === 0 && b.items.length === 0 && b.allTotal === 6, 'admin'), // prettier-ignore
            get('admin list, empty filters and a search text (the client sends them): all six', R_ADMIN, `${ADMIN}?q=nobody&event=&status=&date=all&page=`, 200, (b) => b.total === 6, 'admin'), // prettier-ignore
            get('admin list, page=9: the last page', R_ADMIN, `${ADMIN}?date=all&page=9`, 200, (b) => b.page === 1 && b.items.length === 6, 'admin'), // prettier-ignore
            get('admin list, status=nope: 422 errors.status', R_ADMIN, `${ADMIN}?status=nope`, 422, (b) => typeof b?.errors?.status === 'string', 'admin'), // prettier-ignore
            get('admin list, status=message (a client chip, not a status): 422', R_ADMIN, `${ADMIN}?status=message`, 422, (b) => typeof b?.errors?.status === 'string', 'admin'), // prettier-ignore
            get('admin list, date=never: 422 errors.date', R_ADMIN, `${ADMIN}?date=never`, 422, (b) => typeof b?.errors?.date === 'string', 'admin'), // prettier-ignore
            get('admin list, event=zzz: 422 errors.event', R_ADMIN, `${ADMIN}?event=zzz`, 422, (b) => typeof b?.errors?.event === 'string', 'admin'), // prettier-ignore
            get('admin list, page=0: 422 errors.page', R_ADMIN, `${ADMIN}?page=0`, 422, (b) => typeof b?.errors?.page === 'string', 'admin'), // prettier-ignore
            get(
                'admin list as a customer: 403',
                R_ADMIN,
                ADMIN,
                403,
                (b) => b?.message === 'Administrators only.',
                'cust',
            ),
            get(
                'admin list with no session: 401',
                R_ADMIN,
                ADMIN,
                401,
                (b) => b?.message === 'Sign in required.',
                'anon',
            ),
            get(
                'admin list, v2 twin: 200',
                'GET /api/v2/admin/bookings',
                `${ADMIN_V2}?date=all`,
                200,
                (b) => b.total === 6,
                'admin',
            ),

            // ----- GET /admin/bookings/:id
            get('admin booking 2 (mixed): both lines, the payment, no QR text', R_ADMIN_ID, (ctx) => `${ADMIN}/${ctx.b2}`, 200, (b) =>
                keys(b) === 'booking' && b.booking.items.length === 2 && b.booking.payment.method === 'Card' &&
                !('qrCode' in b.booking) && !PRIVATE.test(JSON.stringify(b)) && b.booking.name === 'Verify User', 'admin'), // prettier-ignore
            get('admin booking 1: no QR text even though it is confirmed and the viewer is an administrator', R_ADMIN_ID, (ctx) => `${ADMIN}/${ctx.b1}`, 200, (b) =>
                b.booking.status === 'confirmed' && !('qrCode' in b.booking) && !JSON.stringify(b).includes('HHB1:'), 'admin'), // prettier-ignore
            get('admin booking 4 (late payment): refund summary', R_ADMIN_ID, (ctx) => `${ADMIN}/${ctx.b4}`, 200, (b) => b.booking.status === 'failed' && b.booking.refund.reason === 'late_payment' && b.booking.refund.status === 'pending', 'admin'), // prettier-ignore
            get('admin booking, an unknown reference: 404', R_ADMIN_ID, `${ADMIN}/HHB-000000-0000`, 404, (b) => b.message === NOT_FOUND.message, 'admin'), // prettier-ignore
            get('admin booking, a malformed reference: 404', R_ADMIN_ID, `${ADMIN}/not-a-ref`, 404, (b) => b.message === NOT_FOUND.message, 'admin'), // prettier-ignore
            get('admin booking as a customer: 403', R_ADMIN_ID, (ctx) => `${ADMIN}/${ctx.b1}`, 403, (b) => b?.message === 'Administrators only.', 'cust'), // prettier-ignore
            get('admin booking with no session: 401', R_ADMIN_ID, (ctx) => `${ADMIN}/${ctx.b1}`, 401, (b) => b?.message === 'Sign in required.', 'anon'), // prettier-ignore
            get('admin booking, v2 twin: 200', 'GET /api/v2/admin/bookings/:id', (ctx) => `${ADMIN_V2}/${ctx.b2}`, 200, (b) => b.booking.items.length === 2, 'admin'), // prettier-ignore

            // ----- GET /admin/bookings/export
            get('export, any time: the 12 columns, one row per line (7 rows), CSV headers', R_EXPORT, `${ADMIN}/export?date=all`, 200, (b, ctx, res) => {
                const rows = parseCsv(b);
                return typeof b === 'string' && b.split('\r\n')[0] === HEADER && rows.length === 8 && rows.every((r) => r.length === 12) &&
                    res.headers.get('content-type') === 'text/csv; charset=utf-8' &&
                    /^attachment; filename="hollow-hall-bookings-\d{4}-\d{2}-\d{2}\.csv"$/.test(res.headers.get('content-disposition') ?? '') && // prettier-ignore
                    new Set(rows.slice(1).map((r) => r[0])).size === 6 && rows[1][0] === ctx.b6;
            }, 'admin'), // prettier-ignore
            get('export: the mixed order is two rows, its total (7500) only on the first, line totals 3000 and 4500', R_EXPORT, `${ADMIN}/export?date=all`, 200, (b, ctx) => {
                const rows = csvRows(b).filter((r) => r[0] === ctx.b2);
                return rows.length === 2 && rows[0][5] === 'General admission' && rows[1][5] === 'VIP' &&
                    rows.map((r) => r.slice(6, 10).join('|')).join() === '2|1500|3000|7500,1|4500|4500|' &&
                    rows[0][1] === 'Verify User' && rows[0][10] === 'Confirmed' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(rows[0][4]) && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(rows[0][11]); // prettier-ignore
            }, 'admin'), // prettier-ignore
            get('export, status=confirmed: the same set as the list (3 bookings, 4 rows)', R_EXPORT, `${ADMIN}/export?status=confirmed&date=all`, 200, (b) =>
                csvRows(b).length === 4 && new Set(csvRows(b).map((r) => r[0])).size === 3 && csvRows(b).every((r) => r[10] === 'Confirmed'), 'admin'), // prettier-ignore
            get('export, date=30d: booking 1 is out (5 bookings, 6 rows)', R_EXPORT, `${ADMIN}/export?date=30d`, 200, (b, ctx) => csvRows(b).length === 6 && !b.includes(ctx.b1), 'admin'), // prettier-ignore
            get('export, status=cancelled: one row, labelled Cancelled', R_EXPORT, `${ADMIN}/export?status=cancelled&date=all`, 200, (b) => csvRows(b).length === 1 && csvRows(b)[0][10] === 'Cancelled', 'admin'), // prettier-ignore
            get('export, page and search text are ignored: all 7 rows', R_EXPORT, `${ADMIN}/export?date=all&page=2&q=x`, 200, (b) => csvRows(b).length === 7, 'admin'), // prettier-ignore
            get('export, status=nope: 422 JSON, no file', R_EXPORT, `${ADMIN}/export?status=nope`, 422, (b, _c, res) => typeof b?.errors?.status === 'string' && !res.headers.get('content-disposition'), 'admin'), // prettier-ignore
            get('export, date=never: 422', R_EXPORT, `${ADMIN}/export?date=never`, 422, (b) => typeof b?.errors?.date === 'string', 'admin'), // prettier-ignore
            get(
                'export as a customer: 403',
                R_EXPORT,
                `${ADMIN}/export`,
                403,
                (b) => b?.message === 'Administrators only.',
                'cust',
            ),
            get(
                'export with no session: 401',
                R_EXPORT,
                `${ADMIN}/export`,
                401,
                (b) => b?.message === 'Sign in required.',
                'anon',
            ),
            get('export, v2 twin: 200', 'GET /api/v2/admin/bookings/export', `${ADMIN_V2}/export?date=all`, 200, (b) => b.split('\r\n')[0] === HEADER && csvRows(b).length === 7, 'admin'), // prettier-ignore
            {
                name: 'no QR secret, QR text, user, hold or payment id, or refund key in the file or in any list',
                custom: async (ctx) => {
                    const files = [
                        (await ctx.admin.request('GET', `${ADMIN}/export?date=all`)).body,
                        JSON.stringify((await ctx.admin.request('GET', `${ADMIN}?date=all`)).body),
                        JSON.stringify((await ctx.cust.request('GET', MINE)).body),
                    ].join('\n');
                    const docs = await withVerifyDb((db) =>
                        db.collection('bookings').find().toArray(),
                    );
                    const hidden = [...ctx.secrets, 'HHB1:', ...docs.flatMap((d) => [String(d.userId), String(d.holdId), String(d.paymentId), d.refund?.idempotencyKey].filter(Boolean))]; // prettier-ignore
                    const leaked = hidden.filter((h) => files.includes(h));
                    return {
                        ok: leaked.length === 0 && hidden.length > 6,
                        detail: `${leaked.length} found`,
                    };
                },
            },
            {
                name: 'no read changed anything: events (stock), holds, bookings, payments and counters are exactly as before',
                custom: async (ctx) => {
                    const after = await everything();
                    return { ok: after === ctx.before };
                },
            },
            {
                name: 'remove the holds, payments, bookings and counters this flow made',
                custom: async () => {
                    await withVerifyDb((db) => resetPaymentData(db));
                    return { ok: true };
                },
            },
        ],
        // AGENTS section 7: the ticket secret, the QR text, the buyer and the session never reach the log
        after: (state, ctx) => {
            const log = readFileSync(join(rootDir, state.processes.app.log), 'utf8');
            const secrets = {
                'QR secrets': ctx.secrets ?? [],
                'QR text': ['HHB1:'],
                'buyer e-mail': ['verify-cust@example.com', 'verify-other@example.com'],
                'card token': ['tok_test_ok_bookings'],
                'cookie value and CSRF token': [ctx.admin.cookie?.split('=')[1], ctx.admin.token, ctx.cust.token].filter(Boolean), // prettier-ignore
            };
            return Object.entries(secrets).map(([label, values]) => {
                const leaked = values.filter((v) => log.includes(v) || log.includes(decodeURIComponent(v))); // prettier-ignore
                return {
                    step: `the server log has no ${label}`,
                    ok: values.length > 0 && leaked.length === 0,
                    ...(leaked.length === 0 && values.length > 0 ? {} : { detail: `${leaked.length} found` }), // prettier-ignore
                };
            });
        },
    };
}
