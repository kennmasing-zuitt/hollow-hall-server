// verify-hh flow `payments` (EBS-63): payment options, start, settle and the booking confirmation,
// with the fake payment provider (PAYMENT_PROVIDER=fake, card and gcash only; it charges nobody).
// Seeds the fixed events plus `Verify Holds`, empties holds, payments and bookings of the verify
// database, signs in two customers and a visitor, makes holds through POST /holds and drives the
// three payment routes (and their /api/v2 twins) with success and the main failures. Tokens pick
// the outcome: tok_test_ok_* succeeds, tok_test_declined_* fails, tok_test_pending_* never ends.
// The last step removes everything it made, because other flows check that no hold, payment or
// booking exists.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { EVENT_IDS, buildHoldsEvent } from '../fixtures/events.mjs';
import { seedEvents } from './events.mjs';

const OPTIONS = (id) => `/api/v1/holds/${id}/payment-options`;
const START = (id) => `/api/v1/holds/${id}/payments`;
const PAYMENT = (id) => `/api/v1/payments/${id}`;
const R_OPTIONS = 'GET /api/v1/holds/:id/payment-options';
const R_START = 'POST /api/v1/holds/:id/payments';
const R_PAYMENT = 'GET /api/v1/payments/:id';
const NO_HOLD = 'Hold not found.';
const NO_PAYMENT = 'Payment not found.';
const H = EVENT_IDS.holds;
const OK = { method: 'card', token: 'tok_test_ok_flow' };
const PENDING = { method: 'card', token: 'tok_test_pending_flow' };
const DECLINED = { method: 'card', token: 'tok_test_declined_flow' };
const REF = /^HHB-\d{6}-\d{4,}$/;

const keys = (b) =>
    Object.keys(b ?? {})
        .sort()
        .join();

// Removes holds, payments, bookings and the reference counters (HHP-, HHB-); other flows check that none is left. Only the verify database: name checked.
export async function resetPaymentData(db) {
    if (db.databaseName !== 'hollow-hall-verify') {
        throw new Error(`Refusing to reset "${db.databaseName}": not the verify database.`);
    }
    for (const name of ['holds', 'payments', 'bookings', 'counters'])
        await db.collection(name).deleteMany({});
}

export function paymentsFlow({ withVerifyDb, signInAs, Browser, mail, rootDir }) {
    const step = (name, route, request, status, check) => ({ name, route, request, status, check });
    const hold = (name, lines, key, check) =>
        step(name, 'POST /api/v1/holds', () => ['POST', '/api/v1/holds', { eventId: H, lines }, {}, { browser: 'cust' }], 201, (b, ctx) => {
            ctx[key] = b?.hold?.id;
            return check ? check(b) : Boolean(b?.hold?.id);
        }); // prettier-ignore
    const options = (name, key, status, check, browser = 'cust', base = OPTIONS) =>
        step(name, R_OPTIONS, (ctx) => ['GET', base(ctx[key] ?? key), undefined, {}, { browser }], status, check); // prettier-ignore
    const start = (name, key, body, status, check, options = { browser: 'cust' }, headers = {}) =>
        step(name, R_START, (ctx) => ['POST', START(ctx[key] ?? key), body, headers, options], status, check); // prettier-ignore
    const read = (name, key, status, check, browser = 'cust', base = PAYMENT) =>
        step(name, R_PAYMENT, (ctx) => ['GET', base(ctx[key] ?? key), undefined, {}, { browser }], status, check); // prettier-ignore
    const isPayment = (b) =>
        keys(b) === 'payment' &&
        ['id', 'method', 'status', 'amount', 'ref'].every((k) => k in b.payment) &&
        !/userId|holdId|provider|idempotency|Centavos|token/.test(JSON.stringify(b));
    const mails = async () => (await mail.list()).messages;

    return {
        about: 'Payments with the fake provider: options (200, 404, 401, v2), start (201 card and gcash, 409 twice and paid, 422 method / token / card fields, 404, 410, 403, 401, Idempotency-Key), settle through GET (succeeded + booking, failed + code, pending stays, simulate ignored, other user 404), one booking, one e-mail without the QR text, stock conserved',
        steps: [
            {
                name: 'seed the verify database (21 events + Verify Holds), empty holds, payments and bookings, sign in two customers, clear the mail catcher',
                custom: async (ctx) => {
                    await withVerifyDb(async (db) => {
                        await seedEvents(db);
                        await resetPaymentData(db);
                        await db.collection('events').insertOne(buildHoldsEvent());
                    });
                    await mail.clear();
                    ctx.cust = new Browser(ctx.browser.origin);
                    ctx.other = new Browser(ctx.browser.origin);
                    ctx.anon = new Browser(ctx.browser.origin);
                    await signInAs(ctx.cust, 'verify-cust@example.com');
                    await signInAs(ctx.other, 'verify-other@example.com');
                    return { ok: Boolean(ctx.cust.sid && ctx.other.sid) };
                },
            },
            hold('hold H1: GA 2 (3000 pesos)', [{ tierId: 'ga', qty: 2 }], 'h1'),
            hold(
                'hold H2: GA 1, for the payment that never ends',
                [{ tierId: 'ga', qty: 1 }],
                'h2',
            ),
            hold('hold H3: GA 1, for the refused requests', [{ tierId: 'ga', qty: 1 }], 'h3'),
            hold('hold H4: GA 1, for the declined card', [{ tierId: 'ga', qty: 1 }], 'h4'),
            hold('hold H5: GA 1, released before it is paid', [{ tierId: 'ga', qty: 1 }], 'h5'),
            hold('hold H6: GA 1, for GCash', [{ tierId: 'ga', qty: 1 }], 'h6'),
            hold('hold H7: GA 1, for the Idempotency-Key', [{ tierId: 'ga', qty: 1 }], 'h7'),
            hold('hold H8: GA 1, for the v2 start twin', [{ tierId: 'ga', qty: 1 }], 'h8'),

            // ----- payment options
            options('options: 200, fake provider, test mode, the methods the provider offers', 'h1', 200, (b) =>
                keys(b) === 'methods,provider,providerLabel,testMode' && b.provider === 'fake' && b.testMode === true &&
                b.methods.join() === 'card,gcash'), // prettier-ignore
            options(
                "options for another user's hold: 404",
                'h1',
                404,
                (b) => b?.message === NO_HOLD,
                'other',
            ),
            options('options for a hold that does not exist: 404', '65f0000000000000000000ff', 404, (b) => b?.message === NO_HOLD), // prettier-ignore
            options(
                'options with a malformed id: 404',
                'not-an-id',
                404,
                (b) => b?.message === NO_HOLD,
            ),
            options(
                'options with no session: 401',
                'h1',
                401,
                (b) => b?.message === 'Sign in required.',
                'anon',
            ),
            step('options, v2 twin: 200', 'GET /api/v2/holds/:id/payment-options', (ctx) => ['GET', `/api/v2/holds/${ctx.h1}/payment-options`, undefined, {}, { browser: 'cust' }], 200, (b) => b.provider === 'fake'), // prettier-ignore

            // ----- refused requests (nothing is written)
            start('start with no CSRF token: 403', 'h3', OK, 403, (b) => b?.message === 'Invalid CSRF token.', { browser: 'cust', csrf: 'none' }), // prettier-ignore
            start('start with no session: 401', 'h3', OK, 401, (b) => b?.message === 'Sign in required.', { browser: 'anon' }), // prettier-ignore
            start("start on another user's hold: 404", 'h3', OK, 404, (b) => b?.message === NO_HOLD, { browser: 'other' }), // prettier-ignore
            start('start on a hold that does not exist: 404', '65f0000000000000000000ff', OK, 404, (b) => b?.message === NO_HOLD), // prettier-ignore
            start('start with a method the provider does not offer (maya): 422 errors.method', 'h3', { method: 'maya' }, 422, (b) => b?.errors?.method === 'Invalid.' && b.message === 'That way to pay is not available.'), // prettier-ignore
            start('start with an unknown method: 422', 'h3', { method: 'cash' }, 422, (b) => typeof b?.errors?.method === 'string'), // prettier-ignore
            start('start a card without a token: 422 errors.token', 'h3', { method: 'card' }, 422, (b) => b?.errors?.token === 'Required.'), // prettier-ignore
            start('start with card fields: 422, the values are not echoed', 'h3', { method: 'card', token: 'tok_test_ok_x', number: '4242424242424242', cvc: '123' }, 422, (b) => Object.keys(b?.errors ?? {}).sort().join() === 'cvc,number' && !JSON.stringify(b).includes('4242')), // prettier-ignore
            start('start with a blank Idempotency-Key: 422', 'h3', OK, 422, (b) => typeof b?.errors?.['Idempotency-Key'] === 'string', { browser: 'cust' }, { 'Idempotency-Key': ' ' }), // prettier-ignore
            {
                name: 'no payment exists after the refused requests',
                custom: async () => {
                    const n = await withVerifyDb((db) =>
                        db.collection('payments').countDocuments(),
                    );
                    return { ok: n === 0, detail: `${n} payments` };
                },
            },

            // ----- start and settle: success
            start('start a card payment on H1: 201 { payment } processing, 3000 pesos, `simulate` ignored', 'h1', { ...OK, newsOptIn: true, simulate: 'succeed' }, 201, (b, ctx) => {
                ctx.p1 = b?.payment?.id;
                return isPayment(b) && b.payment.status === 'processing' && b.payment.amount === 3000 && b.payment.method === 'card' && /^HHP-\d{6}-\d{4,}$/.test(b.payment.ref) && !('bookingRef' in b.payment) && !('failureCode' in b.payment);
            }), // prettier-ignore
            start('start again on H1: 409 a payment is in progress', 'h1', OK, 409, (b) => b?.message === 'A payment is already in progress.'), // prettier-ignore
            step('a change to H1 while its payment is in progress: 409 (the amount in flight is fixed)', 'PUT /api/v1/holds/:id', (ctx) => ['PUT', `/api/v1/holds/${ctx.h1}`, { lines: [{ tierId: 'ga', qty: 3 }] }, {}, { browser: 'cust' }], 409, (b) => b?.message === 'A payment for this hold is in progress.'), // prettier-ignore
            step(
                'release H1 while its payment is in progress: 204, and the hold is kept',
                'DELETE /api/v1/holds/:id',
                (ctx) => ['DELETE', `/api/v1/holds/${ctx.h1}`, undefined, {}, { browser: 'cust' }],
                204,
            ),
            read(
                "read H1's payment as another user: 404",
                'p1',
                404,
                (b) => b?.message === NO_PAYMENT,
                'other',
            ),
            read(
                'read with no session: 401',
                'p1',
                401,
                (b) => b?.message === 'Sign in required.',
                'anon',
            ),
            read(
                'read a payment that does not exist: 404',
                '65f0000000000000000000ff',
                404,
                (b) => b?.message === NO_PAYMENT,
            ),
            read('read a malformed id: 404', 'not-an-id', 404, (b) => b?.message === NO_PAYMENT),
            read('read H1\'s payment: the provider is asked, it is succeeded with a booking reference', 'p1', 200, (b, ctx) => {
                ctx.ref1 = b?.payment?.bookingRef;
                return isPayment(b) && b.payment.status === 'succeeded' && REF.test(b.payment.bookingRef) && !('failureCode' in b.payment);
            }), // prettier-ignore
            read('read it again: the same booking reference, no second booking', 'p1', 200, (b, ctx) => b?.payment?.bookingRef === ctx.ref1), // prettier-ignore
            step('read, v2 twin: 200', 'GET /api/v2/payments/:id', (ctx) => ['GET', `/api/v2/payments/${ctx.p1}`, undefined, {}, { browser: 'cust' }], 200, (b, ctx) => b.payment.id === ctx.p1), // prettier-ignore
            start('start on the paid hold H1: 409 already paid', 'h1', OK, 409, (b) => b?.message === 'These tickets are already paid for.'), // prettier-ignore
            {
                name: 'one confirmed booking: hold paid, tickets sold, payment verified, private code made, one e-mail with the reference and no QR text',
                custom: async (ctx) => {
                    const facts = await withVerifyDb(async (db) => {
                        const bookings = await db.collection('bookings').find().toArray();
                        const h = await db.collection('holds').findOne({ _id: new mongoose.Types.ObjectId(ctx.h1) });
                        const payment = await db.collection('payments').findOne({ ref: { $exists: true }, status: 'succeeded' });
                        return { bookings, hold: h, payment };
                    }); // prettier-ignore
                    const messages = await mails();
                    const [booking] = facts.bookings;
                    ctx.qrSecrets = [booking.qrSecret];
                    const ok =
                        facts.bookings.length === 1 &&
                        booking.ref === ctx.ref1 &&
                        booking.status === 'confirmed' &&
                        /^[2-9A-HJKMNP-TV-Z]{6}$/.test(booking.qrSecret) &&
                        booking.totalCentavos === 300000 &&
                        facts.hold.status === 'paid' &&
                        facts.payment.verifiedAt instanceof Date &&
                        facts.payment.bookingRef === ctx.ref1;
                    // the e-mail goes out after the commit: give it a moment
                    let sent = messages;
                    for (let i = 0; i < 20 && sent.length < 1; i++) {
                        await new Promise((resolve) => setTimeout(resolve, 100));
                        sent = await mails();
                    }
                    const [message] = sent;
                    const stored = await withVerifyDb((db) => db.collection('bookings').findOne({}));
                    return {
                        ok: ok && sent.length === 1 && message.to.join() === 'verify-cust@example.com' && message.subject.includes(ctx.ref1) && message.hasQrText === false && stored.confirmationEmail.status === 'sent' && stored.confirmationEmail.sentAt instanceof Date,
                        detail: JSON.stringify({ bookings: facts.bookings.length, hold: facts.hold?.status, mails: sent.length, hasQrText: message?.hasQrText }),
                    };
                },
            }, // prettier-ignore

            // ----- failure and waiting
            start('start a declined card on H4: 201 processing', 'h4', DECLINED, 201, (b, ctx) => {
                ctx.p4 = b?.payment?.id;
                return b.payment.status === 'processing';
            }), // prettier-ignore
            read('read it: failed with card_declined, no booking reference', 'p4', 200, (b) => b.payment.status === 'failed' && b.payment.failureCode === 'card_declined' && !('bookingRef' in b.payment)), // prettier-ignore
            start('start again on H4 with a good card: 201 (the hold is still active)', 'h4', OK, 201, (b, ctx) => {
                ctx.p4b = b?.payment?.id;
                return b.payment.status === 'processing';
            }), // prettier-ignore
            read(
                'read it: succeeded',
                'p4b',
                200,
                (b) => b.payment.status === 'succeeded' && REF.test(b.payment.bookingRef),
            ),
            start('start a payment that never ends on H2, with `simulate: succeed`: 201', 'h2', { ...PENDING, simulate: 'succeed' }, 201, (b, ctx) => {
                ctx.p2 = b?.payment?.id;
                return b.payment.status === 'processing';
            }), // prettier-ignore
            read('read it: still processing (only the provider can settle it), no booking reference', 'p2', 200, (b) => b.payment.status === 'processing' && !('bookingRef' in b.payment)), // prettier-ignore

            step('start, v2 twin: 201', 'POST /api/v2/holds/:id/payments', (ctx) => ['POST', `/api/v2/holds/${ctx.h8}/payments`, { method: 'gcash' }, {}, { browser: 'cust' }], 201, (b) => b?.payment?.method === 'gcash' && b.payment.status === 'processing' && b.nextAction?.type === 'redirect'), // prettier-ignore

            // ----- e-wallet, Idempotency-Key, released hold
            start('start a GCash payment on H6: 201 and where to approve it', 'h6', { method: 'gcash' }, 201, (b, ctx) => {
                ctx.p6 = b?.payment?.id;
                return b.payment.method === 'gcash' && b.nextAction?.type === 'redirect' && typeof b.nextAction.url === 'string';
            }), // prettier-ignore
            read(
                'read it: succeeded',
                'p6',
                200,
                (b) => b.payment.status === 'succeeded' && REF.test(b.payment.bookingRef),
            ),
            start('start on H7 with an Idempotency-Key: 201', 'h7', OK, 201, (b, ctx) => {
                ctx.p7 = b?.payment?.id;
                return true;
            }, { browser: 'cust' }, { 'Idempotency-Key': 'verify-pay-key-1' }), // prettier-ignore
            start('the same key again: 200 and the same payment', 'h7', OK, 200, (b, ctx) => b?.payment?.id === ctx.p7, { browser: 'cust' }, { 'Idempotency-Key': 'verify-pay-key-1' }), // prettier-ignore
            step(
                'release H5',
                'DELETE /api/v1/holds/:id',
                (ctx) => ['DELETE', `/api/v1/holds/${ctx.h5}`, undefined, {}, { browser: 'cust' }],
                204,
            ),
            start(
                'start on the released hold H5: 410',
                'h5',
                OK,
                410,
                (b) => b?.message === 'This hold has ended.',
            ),
            {
                name: 'three confirmed bookings, three e-mails without the QR text, no booking for the declined or waiting payments, stock conserved',
                custom: async (ctx) => {
                    const facts = await withVerifyDb(async (db) => {
                        ctx.qrSecrets = (await db.collection('bookings').find().toArray()).map((b) => b.qrSecret);
                        const event = await db.collection('events').findOne({ _id: buildHoldsEvent()._id });
                        const holds = await db.collection('holds').find().toArray();
                        const active = holds.filter((h) => h.status === 'active');
                        const heldBy = (tierId) => active.flatMap((h) => h.items).filter((l) => l.tierId === tierId).reduce((n, l) => n + l.qty, 0); // prettier-ignore
                        return {
                            conserved: event.tiers.every((t) => t.sold + heldBy(t.id) + t.remaining === t.quantity),
                            ga: event.tiers.find((t) => t.id === 'ga'),
                            bookings: await db.collection('bookings').countDocuments({ status: 'confirmed' }),
                            failedBookings: await db.collection('bookings').countDocuments({ status: { $ne: 'confirmed' } }),
                            paid: holds.filter((h) => h.status === 'paid').length,
                        };
                    }); // prettier-ignore
                    let sent = await mails();
                    for (let i = 0; i < 30 && sent.length < 3; i++) {
                        await new Promise((resolve) => setTimeout(resolve, 100));
                        sent = await mails();
                    }
                    return {
                        ok: facts.conserved && facts.bookings === 3 && facts.failedBookings === 0 && facts.paid === 3 && facts.ga.sold === 4 && sent.length === 3 && sent.every((m) => m.hasQrText === false),
                        detail: JSON.stringify({ ...facts, ga: undefined, sold: facts.ga.sold, mails: sent.length }),
                    };
                },
            }, // prettier-ignore
            {
                // `flow admin-events`, `flow enquiries` and `flow holds` check that none exists
                name: 'clean up: remove the holds, payments, bookings and the Verify Holds event, and clear the mail catcher',
                custom: async () => {
                    const left = await withVerifyDb(async (db) => {
                        await resetPaymentData(db);
                        await db.collection('events').deleteOne({ _id: buildHoldsEvent()._id });
                        return (
                            (await db.collection('holds').countDocuments()) +
                            (await db.collection('payments').countDocuments()) +
                            (await db.collection('bookings').countDocuments()) +
                            (await db.collection('counters').countDocuments())
                        );
                    });
                    await mail.clear();
                    return { ok: left === 0, detail: `${left} documents left` };
                },
            },
        ],
        // Release gate (AGENTS section 7): a provider token, a card number, the private ticket
        // code, the cookie and the CSRF token of the buyer never reach the server log
        after: (state, ctx) => {
            const log = readFileSync(join(rootDir, state.processes.app.log), 'utf8');
            const secrets = {
                tokens: ['tok_test_ok_flow', 'tok_test_declined_flow', 'tok_test_pending_flow'],
                'card number': ['4242424242424242'],
                'ticket codes (qrSecret)': ctx.qrSecrets ?? [],
                'cookie value and CSRF token': [
                    ctx.cust.cookie?.split('=')[1],
                    ctx.cust.token,
                ].filter(Boolean),
            };
            const checks = [];
            for (const [label, values] of Object.entries(secrets)) {
                const leaked = values.filter(
                    (v) => log.includes(v) || log.includes(decodeURIComponent(v)),
                );
                checks.push({
                    step: `the server log has no ${label}`,
                    ok: values.length > 0 && leaked.length === 0,
                    ...(leaked.length === 0 && values.length > 0
                        ? {}
                        : {
                              detail: values.length
                                  ? `${leaked.length} found`
                                  : 'nothing was checked',
                          }),
                });
            }
            checks.push({
                step: 'the server log has no ticket QR text (HHB1:)',
                ok: !log.includes('HHB1:'),
            });
            return checks;
        },
    };
}
