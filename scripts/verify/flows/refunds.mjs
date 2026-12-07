// verify-hh flow `refunds` (EBS-65): the admin refunds page and the retry of a failed refund, with
// the fake payment provider (PAYMENT_PROVIDER=fake; it charges nobody). Seeds the fixed events plus
// `Verify Holds`, empties holds, payments, bookings and counters of the verify database, signs in a
// customer, an admin and a visitor, and makes six REAL paid bookings through the API (hold, card
// payment with tok_test_ok_*, read the payment). The refund of each booking is then written into
// the verify database in the state a step needs (failed, pending, refunded, over-paid): the fake
// provider lives in the server process, so a flow cannot make it fail by itself, and nothing in the
// 41 endpoints starts a refund yet (EBS-66, EBS-67). Each booking keeps its real succeeded payment,
// so a retry reaches the fake provider and ends `refunded`. The last step removes everything it
// made, because other flows check that no hold, payment or booking exists.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EVENT_IDS, buildHoldsEvent } from '../fixtures/events.mjs';
import { seedEvents } from './events.mjs';
import { resetPaymentData } from './payments.mjs';

const LIST = '/api/v1/admin/refunds';
const LIST_V2 = '/api/v2/admin/refunds';
const retryPath = (ref, base = LIST) => `${base}/${ref}/retry`;
const R_LIST = 'GET /api/v1/admin/refunds';
const R_RETRY = 'POST /api/v1/admin/refunds/:id/retry';
const H = EVENT_IDS.holds;
const OK = { method: 'card', token: 'tok_test_ok_refunds' };
const NOT_FAILED = { code: 'not_failed', message: 'Only a failed refund can be retried.' };
const OVER_PAID = {
    code: 'over_paid',
    message: 'This refund is more than the amount paid, so it cannot be retried.',
};
const NOT_FOUND = 'Refund not found.';
const ROW_KEYS = 'amount,attempts,event,name,paid,reason,ref,status,updatedAt';
const PAGE_KEYS = 'counts,items,page,pageSize,total,totalPages';

const keys = (b) =>
    Object.keys(b ?? {})
        .sort()
        .join();
const same = (body, expected) =>
    keys(body) === keys(expected) && Object.entries(expected).every(([k, v]) => body[k] === v);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The refund of a real booking, written in the state the step needs (the verify database only)
async function seedRefund(db, ref, { status, attempts = 1, minutesAgo, amountCentavos }) {
    if (db.databaseName !== 'hollow-hall-verify') throw new Error('Not the verify database.');
    const booking = await db.collection('bookings').findOne({ ref });
    const payment = await db.collection('payments').findOne({ _id: booking.paymentId });
    const at = new Date(Date.now() - minutesAgo * 60_000);
    await db.collection('bookings').updateOne(
        { ref },
        {
            $set: {
                status: 'cancelled',
                cancelledAt: at,
                refund: {
                    status,
                    amountCentavos: amountCentavos ?? payment.amountCentavos,
                    reason: 'buyer_cancel',
                    updatedAt: at,
                    attempts,
                    paymentId: payment._id,
                    idempotencyKey: `refund-${payment.ref}-${attempts}`,
                },
            },
        },
    );
}

export function refundsFlow({ withVerifyDb, signInAs, Browser, rootDir }) {
    const step = (name, route, request, status, check) => ({ name, route, request, status, check });
    const list = (name, query, status, check, browser = 'admin', base = LIST, route = R_LIST) =>
        step(name, route, () => ['GET', `${base}${query}`, undefined, {}, { browser }], status, check); // prettier-ignore
    const retry = (name, key, status, check, options = { browser: 'admin' }, base = LIST, route = R_RETRY) =>
        step(name, route, (ctx) => ['POST', retryPath(ctx[key] ?? key, base), undefined, {}, options], status, check); // prettier-ignore
    // A real purchase: hold, card payment, read the payment (the confirmed booking is made there)
    const buy = (name, key) => ({
        name,
        custom: async (ctx) => {
            const hold = await ctx.cust.request('POST', '/api/v1/holds', {
                eventId: H,
                lines: [{ tierId: 'ga', qty: 1 }],
            });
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
    const seed = (name, key, state) => ({
        name,
        custom: async (ctx) => {
            await withVerifyDb((db) => seedRefund(db, ctx[key], state));
            return { ok: true };
        },
    });
    const isRow = (r) =>
        keys(r) === ROW_KEYS && keys(r.event) === 'id,title' && typeof r.amount === 'number' &&
        typeof r.paid === 'number' && !Number.isNaN(Date.parse(r.updatedAt)); // prettier-ignore
    const stored = (ctx, key) =>
        withVerifyDb((db) => db.collection('bookings').findOne({ ref: ctx[key] }));

    return {
        about: 'Admin refunds with the fake provider: list (200 with counts and rows, newest first, status filter, empty filters, 422 bad status / page, 401, 403, v2), retry (200 pending, attempts +1, then the background send ends it refunded; 409 not_failed pending / refunded / replay, 409 over_paid, 404 unknown / malformed / no refund, 403 no CSRF token / customer, 401, v2), bookings stay cancelled, no provider id, key or payment id in a response, none in the server log',
        steps: [
            {
                name: 'seed the verify database (21 events + Verify Holds), empty holds, payments and bookings, sign in a customer and an admin',
                custom: async (ctx) => {
                    await withVerifyDb(async (db) => {
                        await seedEvents(db);
                        await resetPaymentData(db);
                        await db.collection('events').insertOne(buildHoldsEvent());
                    });
                    ctx.cust = new Browser(ctx.browser.origin);
                    ctx.admin = new Browser(ctx.browser.origin);
                    ctx.anon = new Browser(ctx.browser.origin);
                    await signInAs(ctx.cust, 'verify-cust@example.com');
                    await signInAs(ctx.admin, 'verify-admin@example.com', { admin: true });
                    return { ok: Boolean(ctx.cust.sid && ctx.admin.sid) };
                },
            },

            // ----- the page is empty before any refund exists
            list('list with no refund: 200, no items, every count 0', '', 200, (b) =>
                keys(b) === PAGE_KEYS && b.items.length === 0 && b.total === 0 && b.totalPages === 1 &&
                b.pageSize === 12 && keys(b.counts) === 'all,failed,pending,refunded' &&
                Object.values(b.counts).every((n) => n === 0)), // prettier-ignore

            buy('buy 1: a real paid booking for the refund that failed', 'b1'),
            buy('buy 2: a real paid booking for the refund still pending', 'b2'),
            buy('buy 3: a real paid booking for the refund that is done', 'b3'),
            buy('buy 4: a real paid booking for the refund above the amount paid', 'b4'),
            buy('buy 5: a real paid booking for the v2 twin of the retry', 'b5'),
            buy('buy 6: a real paid booking that has no refund', 'b6'),
            seed('refund of 1: failed, attempt 1', 'b1', { status: 'failed', minutesAgo: 1 }),
            seed('refund of 2: pending, attempt 1 (touched a moment ago)', 'b2', { status: 'pending', minutesAgo: 2 }), // prettier-ignore
            seed('refund of 3: refunded, attempt 1', 'b3', { status: 'refunded', minutesAgo: 3 }),
            seed('refund of 4: failed, saved above the amount paid', 'b4', { status: 'failed', minutesAgo: 4, amountCentavos: 1_000_000 }), // prettier-ignore
            seed('refund of 5: failed, attempt 3', 'b5', { status: 'failed', attempts: 3, minutesAgo: 5 }), // prettier-ignore

            // ----- list
            step(R_LIST + ' (rows)', R_LIST, () => ['GET', LIST, undefined, {}, { browser: 'admin' }], 200, (b, ctx) =>
                keys(b) === PAGE_KEYS && b.total === 5 && b.page === 1 && b.pageSize === 12 &&
                b.totalPages === 1 && JSON.stringify(b.counts) === JSON.stringify({ all: 5, pending: 1, refunded: 1, failed: 3 }) &&
                b.items.every(isRow) &&
                b.items.map((r) => r.ref).join() === [ctx.b1, ctx.b2, ctx.b3, ctx.b4, ctx.b5].join() &&
                b.items[0].status === 'failed' && b.items[0].amount === 1500 && b.items[0].paid === 1500 &&
                b.items[0].reason === 'buyer_cancel' && b.items[0].attempts === 1 &&
                b.items[0].event.title === 'Verify Holds' && b.items[0].name === 'Verify User' &&
                b.items[3].amount === 10000), // prettier-ignore
            list('list, status=failed&page=1: the three failed, counts unchanged', '?status=failed&page=1', 200, (b) =>
                b.total === 3 && b.items.every((r) => r.status === 'failed') && b.counts.all === 5), // prettier-ignore
            list('list, status=pending: one', '?status=pending', 200, (b) => b.total === 1 && b.items[0].status === 'pending'), // prettier-ignore
            list('list, empty filters (the client sends them all): all five', '?status=&page=', 200, (b) => b.total === 5), // prettier-ignore
            list('list, page=9: the last page', '?page=9', 200, (b) => b.page === 1 && b.items.length === 5), // prettier-ignore
            list('list, status=bogus: 422 errors.status', '?status=bogus', 422, (b) => typeof b?.errors?.status === 'string'), // prettier-ignore
            list('list, page=0: 422 errors.page', '?page=0', 422, (b) => typeof b?.errors?.page === 'string'), // prettier-ignore
            list('list, page=abc: 422', '?page=abc', 422, (b) => typeof b?.errors?.page === 'string'), // prettier-ignore
            list('list with no session: 401', '', 401, (b) => b?.message === 'Sign in required.', 'anon'), // prettier-ignore
            list('list as a customer: 403', '', 403, (b) => b?.message === 'Administrators only.', 'cust'), // prettier-ignore
            list('list, v2 twin: 200', '', 200, (b) => b.total === 5, 'admin', LIST_V2, 'GET /api/v2/admin/refunds'), // prettier-ignore

            // ----- retry: refused
            retry('retry a pending refund (2): 409 not_failed', 'b2', 409, (b) => same(b, NOT_FAILED)), // prettier-ignore
            retry('retry a refunded refund (3): 409 not_failed', 'b3', 409, (b) => same(b, NOT_FAILED)), // prettier-ignore
            retry('retry a refund saved above the amount paid (4): 409 over_paid', 'b4', 409, (b) => same(b, OVER_PAID)), // prettier-ignore
            retry('retry a booking that has no refund (6): 404', 'b6', 404, (b) => b?.message === NOT_FOUND), // prettier-ignore
            retry('retry a reference that does not exist: 404', 'HHB-000000-0000', 404, (b) => b?.message === NOT_FOUND), // prettier-ignore
            retry('retry a malformed reference: 404', 'not-a-ref', 404, (b) => b?.message === NOT_FOUND), // prettier-ignore
            retry('retry with no CSRF token: 403', 'b1', 403, (b) => b?.message === 'Invalid CSRF token.', { browser: 'admin', csrf: 'none' }), // prettier-ignore
            retry('retry with no session: 401', 'b1', 401, (b) => b?.message === 'Sign in required.', { browser: 'anon' }), // prettier-ignore
            retry('retry as a customer: 403', 'b1', 403, (b) => b?.message === 'Administrators only.', { browser: 'cust' }), // prettier-ignore
            {
                name: 'nothing changed after the refused retries: 1 and 4 still failed at attempt 1, 2 pending, 3 refunded',
                custom: async (ctx) => {
                    const [one, two, three, four] = await Promise.all(['b1', 'b2', 'b3', 'b4'].map((k) => stored(ctx, k))); // prettier-ignore
                    const ok = one.refund.status === 'failed' && one.refund.attempts === 1 &&
                        four.refund.status === 'failed' && four.refund.attempts === 1 &&
                        two.refund.status === 'pending' && three.refund.status === 'refunded' &&
                        !('providerRefundId' in one.refund) && !('providerRefundId' in two.refund); // prettier-ignore
                    return { ok };
                },
            },

            // ----- retry: the failed refund of booking 1
            step('retry the failed refund (1), with a body that tries to change it: 200 pending, attempt 2, same amount', R_RETRY, (ctx) => ['POST', retryPath(ctx.b1), { amount: 1, amountCentavos: 1, status: 'refunded', attempts: 77 }, {}, { browser: 'admin' }], 200, (b, ctx) =>
                keys(b) === 'refund' && isRow(b.refund) && b.refund.ref === ctx.b1 && b.refund.status === 'pending' &&
                b.refund.attempts === 2 && b.refund.amount === 1500 && b.refund.paid === 1500), // prettier-ignore
            {
                name: 'the background send ends it refunded at attempt 2; the booking stays cancelled; a provider id is saved but never shown',
                custom: async (ctx) => {
                    let doc;
                    for (let i = 0; i < 50; i++) {
                        doc = await stored(ctx, 'b1');
                        if (doc.refund.status !== 'pending') break;
                        await sleep(100);
                    }
                    const page = await ctx.admin.request('GET', `${LIST}?status=refunded`);
                    return {
                        ok: doc.refund.status === 'refunded' && doc.refund.attempts === 2 && doc.status === 'cancelled' &&
                            /^re_fake_/.test(doc.refund.providerRefundId ?? '') && page.status === 200 &&
                            page.body.items.some((r) => r.ref === ctx.b1) && page.body.counts.refunded === 2 &&
                            !JSON.stringify(page.body).includes(doc.refund.providerRefundId),
                        detail: JSON.stringify({ status: doc.refund.status, attempts: doc.refund.attempts, booking: doc.status }),
                    };
                },
            }, // prettier-ignore
            retry('replay the same retry: 409 not_failed, nothing is sent again', 'b1', 409, (b) => same(b, NOT_FAILED)), // prettier-ignore
            {
                name: 'five retries at once on another failed refund: one 200, four 409, attempt 4, one refund',
                custom: async (ctx) => {
                    await withVerifyDb((db) => seedRefund(db, ctx.b2, { status: 'failed', attempts: 3, minutesAgo: 1 })); // prettier-ignore
                    const answers = await Promise.all(Array.from({ length: 5 }, () => ctx.admin.request('POST', retryPath(ctx.b2)))); // prettier-ignore
                    let doc;
                    for (let i = 0; i < 50; i++) {
                        doc = await stored(ctx, 'b2');
                        if (doc.refund.status !== 'pending') break;
                        await sleep(100);
                    }
                    const codes = answers.map((a) => a.status).sort().join();
                    return {
                        ok: codes === '200,409,409,409,409' && doc.refund.attempts === 4 && doc.refund.status === 'refunded' &&
                            answers.filter((a) => a.status === 409).every((a) => a.body?.code === 'not_failed'),
                        detail: `${codes}, attempts ${doc.refund?.attempts}, ${doc.refund?.status}`,
                    };
                },
            }, // prettier-ignore
            retry('retry, v2 twin (5): 200 pending, attempt 4', 'b5', 200, (b) => b.refund.status === 'pending' && b.refund.attempts === 4, { browser: 'admin' }, '/api/v2/admin/refunds', 'POST /api/v2/admin/refunds/:id/retry'), // prettier-ignore
            {
                name: 'no refund left over: after the sends, 4 failed stays failed (over_paid), the rest are refunded',
                custom: async (ctx) => {
                    for (let i = 0; i < 50; i++) {
                        if ((await stored(ctx, 'b5')).refund.status !== 'pending') break;
                        await sleep(100);
                    }
                    const page = await ctx.admin.request('GET', LIST);
                    return {
                        ok: JSON.stringify(page.body.counts) === JSON.stringify({ all: 5, pending: 0, refunded: 4, failed: 1 }) &&
                            page.body.items.every((r) => r.status === 'refunded' || r.ref === ctx.b4),
                        detail: JSON.stringify(page.body.counts),
                    };
                },
            }, // prettier-ignore
            {
                name: 'no response has a provider refund id, an idempotency key, a payment id, an e-mail or a ticket code',
                custom: async (ctx) => {
                    const page = await ctx.admin.request('GET', LIST);
                    const one = await retry404(ctx);
                    const text = JSON.stringify(page.body) + JSON.stringify(one.body);
                    return { ok: !/re_fake_|refund-HHP|pay_fake_|verify-cust@|qrSecret|HHB1:|idempotency|paymentId|providerRefundId/.test(text) }; // prettier-ignore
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
        // AGENTS section 7: the provider's refund ids, our keys and the people's data never reach the log
        after: (state, ctx) => {
            const log = readFileSync(join(rootDir, state.processes.app.log), 'utf8');
            const secrets = {
                'provider refund ids': ['re_fake_'],
                'refund idempotency keys': ['refund-HHP-'],
                'provider payment ids': ['pay_fake_'],
                'buyer e-mail': ['verify-cust@example.com'],
                'card token': ['tok_test_ok_refunds'],
                'cookie value and CSRF token': [ctx.admin.cookie?.split('=')[1], ctx.admin.token].filter(Boolean), // prettier-ignore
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

    // an unknown booking's answer, for the "no private field" check of an error body too
    function retry404(ctx) {
        return ctx.admin.request('POST', retryPath('HHB-000000-0000'));
    }
}
