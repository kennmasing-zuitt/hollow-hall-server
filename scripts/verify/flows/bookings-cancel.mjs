// verify-hh flow `bookings-cancel` (EBS-66): the customer's whole-booking cancel with the fake
// payment provider (PAYMENT_PROVIDER=fake; it charges nobody). Seeds the fixed events plus
// `Verify Holds`, empties holds, payments, bookings and counters of the verify database, signs in
// two customers, an admin and a visitor, and makes seven REAL paid bookings through the API (hold,
// card payment with tok_test_ok_*, read the payment). It then cancels them: the owner (200, refund
// pending in the answer, refunded a moment later by the fake provider), a repeat (409), another
// customer, an admin who does not own it, an unknown and a malformed reference (404), no session
// (401), no CSRF token (403), a pending booking (409 not_cancellable), a booking whose event starts
// in 20 hours and was never rescheduled (409 cancel_closed; its own event, because the cutoff follows
// the LIVE event), an admin reschedule of another event from 5 days to 10 hours ahead (cancelUntil is
// the new start, the cancel is 200), the v2 twin, and five cancels of one booking at once (one 200, four 409). It checks that stock
// came back once on every tier, the hold stayed `paid`, the snapshot fields did not change, and one
// refund per booking reached the provider. The server log may not hold a QR secret, the QR text, the
// buyer's e-mail, a cookie, a CSRF token or a provider id. The last step removes what it made,
// because other flows check that no hold, payment or booking exists.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EVENT_IDS, buildCancelEvent, buildHoldsEvent } from '../fixtures/events.mjs';
import { seedEvents } from './events.mjs';
import { resetPaymentData } from './payments.mjs';

const BOOKINGS = '/api/v1/bookings';
const BOOKINGS_V2 = '/api/v2/bookings';
const R_CANCEL = 'POST /api/v1/bookings/:id/cancel';
const R_CANCEL_V2 = 'POST /api/v2/bookings/:id/cancel';
const H = EVENT_IDS.holds;
const OK = { method: 'card', token: 'tok_test_ok_cancel' };
const NOT_FOUND = { message: 'Booking not found.' };
const NOT_CANCELLABLE = { code: 'not_cancellable', message: 'This booking cannot be cancelled.' };
const CLOSED = {
    code: 'cancel_closed',
    message: 'Cancel is not available. The event starts in 24 hours or less.',
};
const HOUR = 60 * 60 * 1000;
const GA1 = [{ tierId: 'ga', qty: 1 }];
const MIXED = [
    { tierId: 'ga', qty: 2 },
    { tierId: 'vip', qty: 1 },
];
// Equal by value, whatever the order of the keys of an object
const canon = (v) =>
    Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' && !(v instanceof Date) && typeof v.toHexString !== 'function'
        ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v; // prettier-ignore
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function bookingsCancelFlow({ withVerifyDb, signInAs, Browser, rootDir }) {
    const step = (name, route, request, status, check) => ({ name, route, request, status, check });
    const cancel = (name, route, path, status, check, browser = 'cust', body = {}, options = {}) =>
        step(name, route, (ctx) => ['POST', typeof path === 'function' ? path(ctx) : path, body, {}, { browser, ...options }], status, check); // prettier-ignore
    const buy = (name, key, lines, eventId = H) => ({
        name,
        custom: async (ctx) => {
            const hold = await ctx.cust.request('POST', '/api/v1/holds', { eventId, lines });
            const paying = await ctx.cust.request('POST', `/api/v1/holds/${hold.body?.hold?.id}/payments`, OK); // prettier-ignore
            const paid = await ctx.cust.request('GET', `/api/v1/payments/${paying.body?.payment?.id}`); // prettier-ignore
            ctx[key] = paid.body?.payment?.bookingRef;
            return {
                ok: hold.status === 201 && paying.status === 201 && paid.status === 200 &&
                    paid.body?.payment?.status === 'succeeded' && /^HHB-\d{6}-\d{4,}$/.test(ctx[key] ?? ''),
                detail: `hold ${hold.status}, payment ${paying.status}, read ${paid.status}`,
            };
        },
    }); // prettier-ignore
    const stored = (ctx, key) =>
        withVerifyDb((db) => db.collection('bookings').findOne({ ref: ctx[key] }));
    const tiers = () =>
        withVerifyDb(async (db) => {
            const event = await db.collection('events').findOne({ _id: buildHoldsEvent()._id });
            return Object.fromEntries(event.tiers.map((t) => [t.id, { quantity: t.quantity, sold: t.sold, remaining: t.remaining }])); // prettier-ignore
        });
    // Statechart rule 1 with no active hold left: sold + remaining is the quantity on every tier
    const conserved = (t) => Object.values(t).every((x) => x.quantity === null || x.sold + x.remaining === x.quantity); // prettier-ignore
    const frozen = ({ status, cancelledAt, refund, updatedAt, ...rest }) => rest;
    const edit = (name, key, change) => ({
        name,
        custom: async (ctx) => {
            await withVerifyDb(async (db) => {
                if (db.databaseName !== 'hollow-hall-verify') throw new Error('Not the verify database.'); // prettier-ignore
                await db.collection('bookings').updateOne({ ref: ctx[key] }, change);
            });
            return { ok: true };
        },
    }); // prettier-ignore
    // The fake provider answers inside the server process: the refund is `refunded` a moment after the cancel
    const refundSettles = (name, key, amountCentavos) => ({
        name,
        custom: async (ctx) => {
            let refund;
            for (let i = 0; i < 40; i += 1) {
                refund = (await stored(ctx, key))?.refund;
                if (refund?.status === 'refunded') break;
                await sleep(150);
            }
            return {
                ok: refund?.status === 'refunded' && refund.attempts === 1 && refund.reason === 'buyer_cancel' && refund.amountCentavos === amountCentavos, // prettier-ignore
                detail: JSON.stringify({ status: refund?.status, attempts: refund?.attempts }),
            };
        },
    }); // prettier-ignore

    return {
        about: 'Customer whole-booking cancel with the fake provider: owner 200 (cancelled, refund pending for the full paid amount, no QR code, no-store), body cannot choose amount or lines, repeat 409 not_cancellable, another customer / an admin / unknown / malformed reference 404, no session 401, no CSRF token 403, pending 409 not_cancellable, event 20 h away and never rescheduled 409 cancel_closed (cancellable false), an admin reschedule to 10 h ahead (cancelUntil = the new start, cancel 200, no rescheduledAt in any response), v2 twin, five cancels at once (one 200), stock back once on every tier, hold stays paid, snapshot unchanged, one provider refund per booking, no secret or provider id in the server log',
        steps: [
            {
                name: 'seed the verify database (21 events + Verify Holds), empty holds, payments and bookings, sign in two customers, an admin and a visitor',
                custom: async (ctx) => {
                    await withVerifyDb(async (db) => {
                        await seedEvents(db);
                        await resetPaymentData(db);
                        await db.collection('events').insertOne(buildHoldsEvent());
                        // EBS-105: the cutoff follows the LIVE event, so two cases get their own events
                        await db.collection('events').insertMany([
                            buildCancelEvent(EVENT_IDS.cancelSoon, 'Verify Cancel Soon', new Date(Date.now() + 20 * HOUR)), // prettier-ignore
                            buildCancelEvent(EVENT_IDS.cancelMoved, 'Verify Cancel Moved', new Date(Date.now() + 5 * 24 * HOUR)), // prettier-ignore
                        ]);
                    });
                    ctx.cust = new Browser(ctx.browser.origin);
                    ctx.other = new Browser(ctx.browser.origin);
                    ctx.admin = new Browser(ctx.browser.origin);
                    ctx.anon = new Browser(ctx.browser.origin);
                    await signInAs(ctx.cust, 'verify-cust@example.com');
                    await signInAs(ctx.other, 'verify-other@example.com');
                    await signInAs(ctx.admin, 'verify-admin@example.com', { admin: true });
                    return { ok: Boolean(ctx.cust.sid && ctx.other.sid && ctx.admin.sid) };
                },
            },
            buy('buy 1: a mixed order (GA x2 + VIP x1, 7500 pesos)', 'b1', MIXED),
            buy('buy 2: a booking left confirmed', 'b2', GA1),
            buy('buy 3: a booking to cancel through v2', 'b3', GA1),
            buy('buy 4: a booking to leave pending', 'b4', GA1),
            buy('buy 5: a booking for five cancels at once', 'b5', GA1),
            buy('buy 6: a booking on an event that starts in 20 hours and was never rescheduled', 'b6', GA1, EVENT_IDS.cancelSoon), // prettier-ignore
            buy('buy 7: a booking on an event 5 days away that the admin will move to 10 hours ahead', 'b7', GA1, EVENT_IDS.cancelMoved), // prettier-ignore
            edit('booking 4: pending', 'b4', { $set: { status: 'pending' } }),
            {
                name: 'keep stock, the first booking and the secrets that must stay out of the log; six GA tickets and one VIP are sold',
                custom: async (ctx) => {
                    ctx.tiersBefore = await tiers();
                    ctx.b1Before = await stored(ctx, 'b1');
                    ctx.b2Before = await stored(ctx, 'b2');
                    const docs = await withVerifyDb((db) => db.collection('bookings').find({}, { projection: { qrSecret: 1 } }).toArray()); // prettier-ignore
                    ctx.secrets = docs.map((d) => d.qrSecret).filter(Boolean);
                    const payments = await withVerifyDb((db) => db.collection('payments').find().toArray()); // prettier-ignore
                    ctx.providerIds = payments.map((p) => p.providerPaymentId).filter(Boolean);
                    return {
                        ok: ctx.tiersBefore.ga.sold === 6 && ctx.tiersBefore.vip.sold === 1 && ctx.secrets.length === 7 && ctx.providerIds.length === 7, // prettier-ignore
                        detail: JSON.stringify(ctx.tiersBefore),
                    };
                },
            },

            // ----- who may cancel
            cancel('no session: 401', R_CANCEL, (c) => `${BOOKINGS}/${c.b1}/cancel`, 401, (b) => b?.message === 'Sign in required.', 'anon'), // prettier-ignore
            cancel('signed in but no CSRF token: 403', R_CANCEL, (c) => `${BOOKINGS}/${c.b1}/cancel`, 403, (b) => typeof b?.message === 'string', 'cust', {}, { csrf: 'none' }), // prettier-ignore
            cancel('another customer, with a body naming an amount: 404', R_CANCEL, (c) => `${BOOKINGS}/${c.b1}/cancel`, 404, (b) => same(b, NOT_FOUND), 'other', { amount: 1 }), // prettier-ignore
            cancel('an admin who does not own it: 404', R_CANCEL, (c) => `${BOOKINGS}/${c.b1}/cancel`, 404, (b) => same(b, NOT_FOUND), 'admin'), // prettier-ignore
            cancel('unknown reference: 404', R_CANCEL, `${BOOKINGS}/HHB-000000-0000/cancel`, 404, (b) => same(b, NOT_FOUND)), // prettier-ignore
            cancel('text that is not a reference: 404', R_CANCEL, `${BOOKINGS}/nope/cancel`, 404, (b) => same(b, NOT_FOUND)), // prettier-ignore
            {
                name: 'none of the refusals changed the first booking or the stock',
                custom: async (ctx) => {
                    const now = await stored(ctx, 'b1');
                    return { ok: same(now, ctx.b1Before) && same(await tiers(), ctx.tiersBefore) };
                },
            },

            // ----- the owner cancels
            cancel('the owner cancels the mixed order, a body naming an amount and lines changes nothing: 200, cancelled, refund pending for 7500', R_CANCEL, (c) => `${BOOKINGS}/${c.b1}/cancel`, 200, (b, ctx, res) =>
                Object.keys(b).join() === 'booking' && b.booking.ref === ctx.b1 && b.booking.status === 'cancelled' &&
                typeof b.booking.cancelledAt === 'string' && b.booking.cancellable === false && !('qrCode' in b.booking) &&
                same(Object.keys(b.booking.refund).sort(), ['amount', 'attempts', 'reason', 'status', 'updatedAt']) &&
                b.booking.refund.status === 'pending' && b.booking.refund.amount === 7500 && b.booking.refund.reason === 'buyer_cancel' && b.booking.refund.attempts === 1 &&
                b.booking.total === 7500 && b.booking.items.length === 2 && res.headers.get('cache-control') === 'no-store' && !JSON.stringify(b).includes('HHB1:'),
                'cust', { amount: 1, lines: [{ tierId: 'ga', qty: 1 }], refund: { status: 'refunded' } }), // prettier-ignore
            cancel('the same cancel again: 409 not_cancellable', R_CANCEL, (c) => `${BOOKINGS}/${c.b1}/cancel`, 409, (b) => same(b, NOT_CANCELLABLE)), // prettier-ignore
            refundSettles(
                'the provider refunded the whole 7500 pesos once (attempts 1)',
                'b1',
                750000,
            ),
            {
                name: 'stock: GA 4 and VIP 0 sold, every ticket sold or available; the hold is still paid; the snapshot did not change; one provider refund exists',
                custom: async (ctx) => {
                    const t = await tiers();
                    const booking = await stored(ctx, 'b1');
                    const hold = await withVerifyDb((db) => db.collection('holds').findOne({ _id: booking.holdId })); // prettier-ignore
                    const refunds = await withVerifyDb((db) => db.collection('bookings').countDocuments({ 'refund.status': 'refunded' })); // prettier-ignore
                    return {
                        ok: t.ga.sold === 4 && t.vip.sold === 0 && t.vip.remaining === ctx.tiersBefore.vip.remaining + 1 && t.ga.remaining === ctx.tiersBefore.ga.remaining + 2 && conserved(t) && // prettier-ignore
                            hold.status === 'paid' && booking.status === 'cancelled' && same(frozen(booking), frozen(ctx.b1Before)) && refunds === 1, // prettier-ignore
                        detail: JSON.stringify(t),
                    };
                },
            },
            step('my booking after the cancel: 200, cancelled, refund refunded, still no QR code', R_CANCEL.replace('POST', 'GET').replace('/cancel', ''), (c) => ['GET', `${BOOKINGS}/${c.b1}`, undefined, {}, { browser: 'cust' }], 200, (b) =>
                b.booking.status === 'cancelled' && b.booking.refund.status === 'refunded' && b.booking.refund.amount === 7500 && !('qrCode' in b.booking)), // prettier-ignore

            // ----- not eligible
            cancel('a pending booking: 409 not_cancellable', R_CANCEL, (c) => `${BOOKINGS}/${c.b4}/cancel`, 409, (b) => same(b, NOT_CANCELLABLE)), // prettier-ignore
            step(
                'an event 20 hours away, never rescheduled: my booking says cancellable false',
                'GET /api/v1/bookings/:id',
                (c) => ['GET', `${BOOKINGS}/${c.b6}`, undefined, {}, { browser: 'cust' }],
                200,
                (b) =>
                    // prettier-ignore
                    b.booking.cancellable === false && Date.parse(b.booking.cancelUntil) < Date.now(),
            ),
            cancel('an event that starts in 20 hours, never rescheduled: 409 cancel_closed with the API message', R_CANCEL, (c) => `${BOOKINGS}/${c.b6}/cancel`, 409, (b) => same(b, CLOSED)), // prettier-ignore
            {
                name: 'the booking inside 24 hours and the pending one are untouched: no refund, no stock moved',
                custom: async (ctx) => {
                    const b6 = await stored(ctx, 'b6');
                    const b4 = await stored(ctx, 'b4');
                    const t = await tiers();
                    return { ok: b6.status === 'confirmed' && !b6.refund && b4.status === 'pending' && !b4.refund && t.ga.sold === 4 && t.vip.sold === 0 }; // prettier-ignore
                },
            },

            // ----- a reschedule (EBS-105, decision 1C): the cutoff follows the live start, and the buyer gets 24 h from the change
            {
                name: 'the admin moves the start of the event of booking 7 from 5 days to 10 hours ahead: 200, and the response has no rescheduledAt',
                custom: async (ctx) => {
                    const startsAt = new Date(Date.now() + 10 * HOUR);
                    ctx.movedStart = startsAt.toISOString();
                    const res = await ctx.admin.request('PATCH', `/api/v1/admin/events/${EVENT_IDS.cancelMoved}`, { startsAt: ctx.movedStart, gatesAt: new Date(startsAt.getTime() - HOUR).toISOString() }); // prettier-ignore
                    const doc = await withVerifyDb((db) => db.collection('events').findOne({ _id: buildCancelEvent(EVENT_IDS.cancelMoved, '', new Date())._id })); // prettier-ignore
                    return {
                        ok: res.status === 200 && res.body?.event?.startsAt === ctx.movedStart && !JSON.stringify(res.body).includes('rescheduledAt') && doc.rescheduledAt instanceof Date, // prettier-ignore
                        detail: `HTTP ${res.status}, stored rescheduledAt ${doc?.rescheduledAt instanceof Date}`,
                    };
                },
            },
            step('booking 7 after the reschedule: 200, cancellable, cancelUntil is the new start, the frozen start did not move', 'GET /api/v1/bookings/:id', (c) => ['GET', `${BOOKINGS}/${c.b7}`, undefined, {}, { browser: 'cust' }], 200, (b, ctx) => // prettier-ignore
                b.booking.cancellable === true && b.booking.cancelUntil === ctx.movedStart && b.booking.event.startsAt !== ctx.movedStart && !JSON.stringify(b).includes('rescheduledAt')), // prettier-ignore
            cancel('booking 7 is cancelled 10 hours before the new start: 200, refund pending for 1500', R_CANCEL, (c) => `${BOOKINGS}/${c.b7}/cancel`, 200, (b, ctx) => b.booking.ref === ctx.b7 && b.booking.status === 'cancelled' && b.booking.refund.status === 'pending' && b.booking.refund.amount === 1500 && b.booking.cancelUntil === ctx.movedStart), // prettier-ignore
            refundSettles('the provider refunded booking 7 (1500 pesos) once', 'b7', 150000),

            // ----- v2 twin
            cancel('v2 twin: cancel booking 3: 200, cancelled', R_CANCEL_V2, (c) => `${BOOKINGS_V2}/${c.b3}/cancel`, 200, (b, ctx) => b.booking.ref === ctx.b3 && b.booking.status === 'cancelled' && b.booking.refund.status === 'pending' && b.booking.refund.amount === 1500), // prettier-ignore
            cancel('v2 twin: the same cancel again: 409', R_CANCEL_V2, (c) => `${BOOKINGS_V2}/${c.b3}/cancel`, 409, (b) => same(b, NOT_CANCELLABLE)), // prettier-ignore
            refundSettles('the provider refunded booking 3 (1500 pesos) once', 'b3', 150000),

            // ----- five cancels at once
            {
                name: 'five cancels of booking 5 at the same time: one 200 and four 409 not_cancellable',
                custom: async (ctx) => {
                    const before = (await tiers()).ga;
                    const results = await Promise.all(Array.from({ length: 5 }, () => ctx.cust.request('POST', `${BOOKINGS}/${ctx.b5}/cancel`, {}))); // prettier-ignore
                    const statuses = results
                        .map((r) => r.status)
                        .sort()
                        .join();
                    const lost = results.filter((r) => r.status === 409);
                    const after = (await tiers()).ga;
                    return {
                        ok: statuses === '200,409,409,409,409' && lost.every((r) => r.body?.code === 'not_cancellable') && after.sold === before.sold - 1 && after.remaining === before.remaining + 1, // prettier-ignore
                        detail: `${statuses}; GA sold ${before.sold} -> ${after.sold}`,
                    };
                },
            },
            refundSettles('one refund of 1500 pesos for booking 5 (attempts 1)', 'b5', 150000),
            {
                name: 'every booking has at most one refund, four bookings are cancelled, stock is conserved (GA 2 sold: bookings 2 and 4, VIP 0)',
                custom: async () => {
                    const docs = await withVerifyDb((db) =>
                        db.collection('bookings').find().toArray(),
                    );
                    const cancelled = docs.filter((d) => d.status === 'cancelled');
                    const t = await tiers();
                    return {
                        ok: cancelled.length === 4 && cancelled.every((d) => d.refund?.status === 'refunded' && d.refund.attempts === 1) &&
                            docs.filter((d) => d.refund).length === 4 && t.ga.sold === 2 && t.vip.sold === 0 && conserved(t), // prettier-ignore
                        detail: JSON.stringify(t),
                    };
                },
            },
            {
                name: 'remove the holds, payments, bookings, counters and the Verify Holds event this flow made',
                custom: async () => {
                    await withVerifyDb(async (db) => {
                        await resetPaymentData(db);
                        await db.collection('events').deleteOne({ _id: buildHoldsEvent()._id });
                        await db.collection('events').deleteMany({ _id: { $in: [EVENT_IDS.cancelSoon, EVENT_IDS.cancelMoved].map((hex) => buildCancelEvent(hex, '', new Date())._id) } }); // prettier-ignore
                    });
                    return { ok: true };
                },
            },
        ],
        // AGENTS section 7: the ticket secret, the QR text, the buyer, the session and the provider's ids never reach the log
        after: (state, ctx) => {
            const log = readFileSync(join(rootDir, state.processes.app.log), 'utf8');
            const secrets = {
                'QR secrets': ctx.secrets ?? [],
                'QR text': ['HHB1:'],
                'buyer e-mail': ['verify-cust@example.com', 'verify-other@example.com'],
                'card token': ['tok_test_ok_cancel'],
                'provider payment ids': ctx.providerIds ?? [],
                'cookie value and CSRF token': [ctx.cust.cookie?.split('=')[1], ctx.cust.token, ctx.admin.token].filter(Boolean), // prettier-ignore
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
