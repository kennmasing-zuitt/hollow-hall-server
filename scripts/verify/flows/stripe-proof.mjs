// verify-hh flow `stripe-proof` (EBS-63, acceptance criteria 3, 4 and 9): ONE Stripe TEST payment and
// ONE Stripe TEST refund, end to end through this API, read back from Stripe. Opt-in, never part of
// the tour: it calls the real Stripe test API, so it refuses to run unless the server was started
// with `npm run verify -- up --provider stripe` (test key from ~/.config/hollow-hall/stripe-test.env).
//
// What it does: seeds the fixed events plus `Verify Holds` (and a PHP 10 tier), signs in a customer
// and an admin, then through the API: payment options (stripe, card only), GCash refused (422), a
// PHP 10 hold refused as below Stripe's minimum (422), a declined card (`pm_card_chargeDeclined`,
// failed), then the real payment with `pm_card_visa`, read until `succeeded` with a booking. It
// reads the payment intent from Stripe (status, amount, currency) and checks our database. The
// refund starts from an intent written into the verify database exactly as startRefund writes it
// (no route starts a refund before EBS-66/67); sending it, the provider call and the `refunded`
// read are the real path (the refund timer runs every 5 s). It then reads the refund from Stripe.
// Evidence goes to `stripe-proof.json` in the evidence folder: our references, shortened provider
// ids, statuses, amounts and currency, from API reads only. The key is never printed, logged or
// saved: the flow also looks for it in its own output and in the server log, and fails if found.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { EVENT_IDS, buildHoldsEvent } from '../fixtures/events.mjs';
import { seedEvents } from './events.mjs';
import { resetPaymentData } from './payments.mjs';

const H = EVENT_IDS.holds;
const OPTIONS = (id) => `/api/v1/holds/${id}/payment-options`;
const START = (id) => `/api/v1/holds/${id}/payments`;
const PAYMENT = (id) => `/api/v1/payments/${id}`;
const REFUNDS = '/api/v1/admin/refunds?status=refunded';
const VISA = { method: 'card', token: 'pm_card_visa' };
const DECLINED = { method: 'card', token: 'pm_card_chargeDeclined' };
const TINY_TIER = {
    id: 'tiny',
    name: 'Tiny',
    type: 'ga',
    priceCentavos: 1000, // PHP 10: below Stripe's minimum (about PHP 32)
    quantity: 10,
    sold: 0,
    remaining: 10,
    sortOrder: 4,
    inclusions: ['Entry to the event'],
};
const REF_BOOKING = /^HHB-\d{6}-\d{4,}$/;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Provider ids are shortened: enough to find the object, never a secret
const short = (id) =>
    typeof id === 'string' && id.length > 12 ? `${id.slice(0, 8)}...${id.slice(-4)}` : id;

async function stripeGet(key, path) {
    const res = await fetch(`https://api.stripe.com${path}`, {
        headers: { Authorization: ['Bearer', key].join(' ') },
        signal: AbortSignal.timeout(15_000),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
}

// Calls `read` every `everyMs` until `done(result)`, at most `maxMs`
async function until(read, done, { everyMs = 1000, maxMs = 40_000 } = {}) {
    let last;
    for (let waited = 0; waited <= maxMs; waited += everyMs) {
        last = await read();
        if (done(last)) return last;
        await sleep(everyMs);
    }
    return last;
}

export function stripeProofFlow({
    withVerifyDb,
    signInAs,
    Browser,
    serverProvider,
    readStripeKey,
    rootDir,
}) {
    const step = (name, route, request, status, check) => ({ name, route, request, status, check });
    const proof = {};

    return {
        about: 'ONE Stripe TEST payment and ONE Stripe TEST refund through the API (needs `up --provider stripe`): options (stripe, card, testMode), GCash 422, PHP 10 below the minimum 422, declined card failed, pm_card_visa succeeded with one booking, Stripe says succeeded with our amount and PHP, refund started as startRefund writes it and sent by the refund timer, refunded in the admin list, Stripe says the refund succeeded; no key in the output or the server log',
        steps: [
            {
                name: 'the server runs with Stripe, and Stripe accepts the test key (HTTP 200 on a read)',
                custom: async (ctx) => {
                    const provider = serverProvider();
                    if (provider !== 'stripe') {
                        return { ok: false, detail: `the server provider is ${provider}: run \`down\`, then \`up --provider stripe\`` };
                    }
                    ctx.key = readStripeKey();
                    const read = await stripeGet(ctx.key, '/v1/payment_intents?limit=1');
                    return { ok: read.status === 200, detail: `Stripe answered HTTP ${read.status}` };
                },
            }, // prettier-ignore
            {
                name: 'seed the verify database (21 events + Verify Holds with a PHP 10 tier), empty holds, payments and bookings, sign in a customer and an admin',
                custom: async (ctx) => {
                    await withVerifyDb(async (db) => {
                        await seedEvents(db);
                        await resetPaymentData(db);
                        const event = buildHoldsEvent();
                        event.tiers.push(TINY_TIER);
                        await db.collection('events').insertOne(event);
                    });
                    ctx.cust = new Browser(ctx.browser.origin);
                    ctx.admin = new Browser(ctx.browser.origin);
                    await signInAs(ctx.cust, 'verify-cust@example.com');
                    await signInAs(ctx.admin, 'verify-admin@example.com', { admin: true });
                    ctx.gaBefore = await withVerifyDb(async (db) =>
                        (await db.collection('events').findOne({ _id: buildHoldsEvent()._id })).tiers.find((t) => t.id === 'ga')); // prettier-ignore
                    return { ok: Boolean(ctx.cust.sid && ctx.admin.sid) && ctx.gaBefore.remaining === 100 };
                },
            }, // prettier-ignore

            step('hold 1 ticket of general admission (PHP 1,500): 201', 'POST /api/v1/holds',
                () => ['POST', '/api/v1/holds', { eventId: H, lines: [{ tierId: 'ga', qty: 1 }] }, {}, { browser: 'cust' }], 201,
                (b, ctx) => { ctx.hold = b?.hold?.id; return Boolean(ctx.hold); }), // prettier-ignore
            step('payment options: Stripe, test mode, card only', 'GET /api/v1/holds/:id/payment-options',
                (ctx) => ['GET', OPTIONS(ctx.hold), undefined, {}, { browser: 'cust' }], 200,
                (b) => JSON.stringify(b) === JSON.stringify({ provider: 'stripe', providerLabel: 'Stripe', testMode: true, methods: ['card'] })), // prettier-ignore
            step('GCash is not offered while Stripe is active: 422', 'POST /api/v1/holds/:id/payments',
                (ctx) => ['POST', START(ctx.hold), { method: 'gcash' }, {}, { browser: 'cust' }], 422,
                (b) => typeof b?.errors?.method === 'string'), // prettier-ignore

            step('hold 1 ticket of the PHP 10 tier: 201', 'POST /api/v1/holds',
                () => ['POST', '/api/v1/holds', { eventId: H, lines: [{ tierId: 'tiny', qty: 1 }] }, {}, { browser: 'cust' }], 201,
                (b, ctx) => { ctx.tiny = b?.hold?.id; return Boolean(ctx.tiny); }), // prettier-ignore
            step('pay PHP 10: below the smallest amount Stripe accepts: 422 { errors: { amount } }', 'POST /api/v1/holds/:id/payments',
                (ctx) => ['POST', START(ctx.tiny), VISA, {}, { browser: 'cust' }], 422,
                (b) => typeof b?.errors?.amount === 'string' && !JSON.stringify(b).includes('stripe')), // prettier-ignore
            {
                name: 'that attempt is saved as failed (amount_too_small), nothing is processing, the PHP 10 hold is still active',
                custom: async (ctx) => {
                    const facts = await withVerifyDb(async (db) => {
                        const hold = await db.collection('holds').findOne({ _id: new mongoose.Types.ObjectId(ctx.tiny) });
                        const attempts = await db.collection('payments').find({ holdId: hold._id }).toArray();
                        return { hold: hold.status, attempts: attempts.map((a) => `${a.status}:${a.failureCode}:${a.providerPaymentId ?? 'no-id'}`) };
                    });
                    return { ok: facts.hold === 'active' && facts.attempts.join() === 'failed:amount_too_small:no-id', detail: JSON.stringify(facts) };
                },
            }, // prettier-ignore

            step('pay with a card Stripe declines (pm_card_chargeDeclined): 201 and the attempt is failed (card_declined)', 'POST /api/v1/holds/:id/payments',
                (ctx) => ['POST', START(ctx.hold), DECLINED, {}, { browser: 'cust' }], 201,
                (b) => b?.payment?.status === 'failed' && b.payment.failureCode === 'card_declined'), // prettier-ignore
            step('pay with pm_card_visa: 201, the attempt is processing', 'POST /api/v1/holds/:id/payments',
                (ctx) => ['POST', START(ctx.hold), VISA, {}, { browser: 'cust' }], 201,
                (b, ctx) => {
                    ctx.payment = b?.payment?.id;
                    ctx.amountPesos = b?.payment?.amount;
                    return b?.payment?.status === 'processing' && b.payment.method === 'card' && b.payment.amount === 1500;
                }), // prettier-ignore
            {
                name: 'GET /payments/:id until Stripe says succeeded: succeeded with a booking reference (HHB-)',
                custom: async (ctx) => {
                    const read = () => ctx.cust.request('GET', PAYMENT(ctx.payment));
                    const res = await until(read, (r) => r.body?.payment?.status !== 'processing');
                    const payment = res.body?.payment;
                    ctx.bookingRef = payment?.bookingRef;
                    ctx.paymentRef = payment?.ref;
                    return {
                        ok: res.status === 200 && payment?.status === 'succeeded' && REF_BOOKING.test(ctx.bookingRef ?? ''),
                        detail: `HTTP ${res.status}, status ${payment?.status}, code ${payment?.failureCode}`,
                    };
                },
            }, // prettier-ignore
            step('read the payment again: still succeeded, the same booking reference', 'GET /api/v1/payments/:id',
                (ctx) => ['GET', PAYMENT(ctx.payment), undefined, {}, { browser: 'cust' }], 200,
                (b, ctx) => b?.payment?.status === 'succeeded' && b.payment.bookingRef === ctx.bookingRef), // prettier-ignore
            {
                name: 'Stripe says the payment intent succeeded, with our amount and PHP (API read from Stripe)',
                custom: async (ctx) => {
                    const row = await withVerifyDb((db) => db.collection('payments').findOne({ ref: ctx.paymentRef }));
                    ctx.row = { providerPaymentId: row?.providerPaymentId, status: row?.status, provider: row?.provider, amountCentavos: row?.amountCentavos, currency: row?.currency };
                    const read = await stripeGet(ctx.key, `/v1/payment_intents/${encodeURIComponent(row?.providerPaymentId ?? 'none')}`);
                    const pi = read.body;
                    ctx.pi = { id: pi.id, status: pi.status, amount: pi.amount, currency: pi.currency, reference: pi.metadata?.reference };
                    return {
                        ok: read.status === 200 && pi.status === 'succeeded' && pi.amount === row.amountCentavos && pi.currency === 'php' && pi.metadata?.reference === ctx.paymentRef,
                        detail: `HTTP ${read.status}, ${pi.status}, ${pi.amount} ${pi.currency}`,
                    };
                },
            }, // prettier-ignore
            {
                name: 'our database agrees: payment succeeded (provider stripe, pi_ id, 150000 PHP), hold paid, ONE confirmed booking, stock 100 -> 99 (1 sold)',
                custom: async (ctx) => {
                    const facts = await withVerifyDb(async (db) => {
                        const bookings = await db.collection('bookings').find().toArray();
                        const hold = await db.collection('holds').findOne({ _id: new mongoose.Types.ObjectId(ctx.hold) });
                        const event = await db.collection('events').findOne({ _id: buildHoldsEvent()._id });
                        const ga = event.tiers.find((t) => t.id === 'ga');
                        const payments = await db.collection('payments').find({ holdId: hold._id }).sort({ createdAt: 1 }).toArray();
                        return {
                            bookings: bookings.map((b) => `${b.ref}:${b.status}`),
                            hold: hold.status,
                            ga: { remaining: ga.remaining, sold: ga.sold },
                            attempts: payments.map((p) => `${p.status}${p.failureCode ? `:${p.failureCode}` : ''}`),
                        };
                    });
                    ctx.facts = facts;
                    return {
                        ok: ctx.row.status === 'succeeded' && ctx.row.provider === 'stripe' && /^pi_/.test(ctx.row.providerPaymentId ?? '') &&
                            ctx.row.amountCentavos === 150_000 && ctx.row.currency === 'PHP' && facts.hold === 'paid' &&
                            facts.bookings.join() === `${ctx.bookingRef}:confirmed` && facts.ga.remaining === ctx.gaBefore.remaining - 1 &&
                            facts.ga.sold === ctx.gaBefore.sold + 1 && facts.attempts.join() === 'failed:card_declined,succeeded',
                        detail: JSON.stringify(facts),
                    };
                },
            }, // prettier-ignore
            {
                name: 'start the refund as startRefund writes it (pending, buyer_cancel, key refund-<HHP>-1; no route starts one before EBS-66/67)',
                custom: async (ctx) => {
                    await withVerifyDb(async (db) => {
                        if (db.databaseName !== 'hollow-hall-verify') throw new Error('Not the verify database.');
                        const booking = await db.collection('bookings').findOne({ ref: ctx.bookingRef });
                        const payment = await db.collection('payments').findOne({ _id: booking.paymentId });
                        const at = new Date(Date.now() - 10 * 60_000); // old enough for the timer's scan
                        await db.collection('bookings').updateOne(
                            { ref: ctx.bookingRef },
                            { $set: { status: 'cancelled', cancelledAt: at, refund: {
                                status: 'pending', amountCentavos: payment.amountCentavos, reason: 'buyer_cancel',
                                updatedAt: at, attempts: 1, paymentId: payment._id, idempotencyKey: `refund-${payment.ref}-1`,
                            } } },
                        );
                    });
                    return { ok: true };
                },
            }, // prettier-ignore
            {
                name: 'the refund timer sends it: GET /admin/refunds?status=refunded lists the booking (wait up to 40 s)',
                custom: async (ctx) => {
                    const read = () => ctx.admin.request('GET', REFUNDS);
                    const res = await until(read, (r) => r.body?.items?.some((i) => i.ref === ctx.bookingRef));
                    const row = res.body?.items?.find((i) => i.ref === ctx.bookingRef);
                    ctx.adminRow = row && { status: row.status, amount: row.amount, paid: row.paid, reason: row.reason };
                    return { ok: res.status === 200 && row?.status === 'refunded' && row.amount === 1500 && row.paid === 1500, detail: JSON.stringify(ctx.adminRow ?? res.body).slice(0, 200) };
                },
            }, // prettier-ignore
            {
                name: 'Stripe says the refund succeeded, for our amount, PHP and our payment intent (API read from Stripe)',
                custom: async (ctx) => {
                    const booking = await withVerifyDb((db) => db.collection('bookings').findOne({ ref: ctx.bookingRef }));
                    const refundId = booking?.refund?.providerRefundId;
                    ctx.local = { bookingStatus: booking?.status, refundStatus: booking?.refund?.status, attempts: booking?.refund?.attempts, amountCentavos: booking?.refund?.amountCentavos };
                    const read = await stripeGet(ctx.key, `/v1/refunds/${encodeURIComponent(refundId ?? 'none')}`);
                    const refund = read.body;
                    ctx.re = { id: refund.id, status: refund.status, amount: refund.amount, currency: refund.currency, paymentIntentMatches: refund.payment_intent === ctx.pi.id };
                    return {
                        ok: read.status === 200 && /^re_/.test(refundId ?? '') && refund.status === 'succeeded' && refund.amount === ctx.row.amountCentavos &&
                            refund.currency === 'php' && ctx.re.paymentIntentMatches && ctx.local.refundStatus === 'refunded' && ctx.local.attempts === 1,
                        detail: `HTTP ${read.status}, ${refund.status}, ${refund.amount} ${refund.currency}`,
                    };
                },
            }, // prettier-ignore
            {
                name: 'save the evidence (stripe-proof.json): our references, shortened provider ids, statuses, amounts, currency',
                custom: async (ctx, state) => {
                    Object.assign(proof, {
                        flow: 'stripe-proof',
                        at: new Date().toISOString(),
                        provider: 'stripe',
                        testMode: true,
                        keyKind: 'test (value never saved)',
                        payment: {
                            ourPaymentRef: ctx.paymentRef,
                            apiStatus: 'succeeded',
                            amountPesos: ctx.amountPesos,
                            bookingRef: ctx.bookingRef,
                            stripe: { intent: short(ctx.pi.id), status: ctx.pi.status, amountCentavos: ctx.pi.amount, currency: ctx.pi.currency },
                            amountMatches: ctx.pi.amount === ctx.row.amountCentavos,
                            currencyMatches: ctx.pi.currency === 'php' && ctx.row.currency === 'PHP',
                        },
                        localPersistence: {
                            payment: { ...ctx.row, providerPaymentId: short(ctx.row.providerPaymentId) },
                            ...ctx.facts,
                        },
                        refund: {
                            apiStatus: ctx.adminRow,
                            local: ctx.local,
                            stripe: { refund: short(ctx.re.id), status: ctx.re.status, amountCentavos: ctx.re.amount, currency: ctx.re.currency, paymentIntentMatches: ctx.re.paymentIntentMatches },
                        },
                        otherChecks: { optionsProvider: 'stripe', gcash: 422, belowMinimum: 422, declinedCard: 'failed:card_declined' },
                    });
                    ctx.proofText = `${JSON.stringify(proof, null, 2)}\n`;
                    writeFileSync(join(rootDir, state.evidence, 'stripe-proof.json'), ctx.proofText);
                    return { ok: true };
                },
            }, // prettier-ignore
            {
                // other flows check that no hold, payment or booking is left
                name: 'clean up: remove the holds, payments, bookings and the Verify Holds event',
                custom: async () => {
                    const left = await withVerifyDb(async (db) => {
                        await resetPaymentData(db);
                        await db.collection('events').deleteOne({ _id: buildHoldsEvent()._id });
                        return (await db.collection('bookings').countDocuments()) + (await db.collection('payments').countDocuments());
                    });
                    return { ok: left === 0 };
                },
            }, // prettier-ignore
        ],

        // No key in the output of this flow and none in the server log (prefix + body, not printed)
        after: (state, ctx) => {
            const log = readFileSync(join(rootDir, state.processes.app.log), 'utf8');
            const key = ctx.key ?? '';
            const body = key.replace(/^[a-z]+_test_/, '');
            const outputs = {
                'the flow output': `${ctx.proofText ?? ''}${JSON.stringify(proof)}`,
                'the server log': log,
            };
            return Object.entries(outputs).map(([label, text]) => {
                const leaked =
                    key.length > 0 &&
                    (text.includes(key) || (body.length >= 8 && text.includes(body)));
                return {
                    step: `${label} has no Stripe key (prefix + body)`,
                    ok: key.length > 0 && !leaked,
                    ...(key.length > 0 && !leaked
                        ? {}
                        : { detail: key.length ? 'found' : 'nothing was checked' }),
                };
            });
        },
    };
}
