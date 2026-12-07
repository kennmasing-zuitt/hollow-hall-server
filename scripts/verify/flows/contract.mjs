// verify-hh flow `contract` (EBS-69, acceptance 2): every one of the 41 v1 method/path pairs of the
// Confluence page, against the built server, as a visitor, a customer, another customer, an admin
// and a browser that sends no CSRF token. Each pair gets the call its access rule allows (the status of
// the page), the denials its rule needs (401 signed out, 403 a customer on an admin row, 404 another
// customer on a row that belongs to the owner, 403 with no token on a write), and the matrix goes to
// `contract-matrix.json` in the evidence folder (41 rows). It uses the fake payment provider
// (PAYMENT_PROVIDER=fake, charges nobody), makes its paid bookings through the API, and gives the
// verify database back the way `flow events` expects it. It does NOT check GET /health (the page's
// 41 do not include it; `flow smoke` does).
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EVENT_IDS, buildHoldsEvent } from '../fixtures/events.mjs';
import { fixtureEndpoints } from '../contract-check.mjs';
import { seedEvents } from './events.mjs';
import { resetPaymentData } from './payments.mjs';

const H = EVENT_IDS.holds;
const V1 = '/api/v1';
const CARD = { method: 'card', token: 'tok_test_ok_contract' };
const PNG = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(56),
]);
const PASSWORD = 'Password123!';
const MIXED = [{ tierId: 'ga', qty: 2 }, { tierId: 'vip', qty: 1 }]; // prettier-ignore
const iso = (days, hours = 0) =>
    new Date(Date.now() + days * 86_400_000 + hours * 3_600_000).toISOString();
const eventBody = () => ({
    title: 'Contract Night', category: 'Bands', description: 'One night at the hall.',
    startsAt: iso(30), gatesAt: iso(30, -2), venue: 'Hall A, Manila', venueName: 'Hall A',
    venueAddress: '1 Main Street', venueDetail: 'Gate 2', city: 'Manila',
    tiers: [{ name: 'General admission', type: 'ga', price: 1500, quantity: 100 }],
}); // prettier-ignore
const photoForm = () => {
    const form = new FormData();
    form.append('photo', new Blob([PNG], { type: 'image/png' }), 'a.png');
    return form;
};

export function contractFlow({ withVerifyDb, signInAs, Browser, rootDir }) {
    // One row per page endpoint, in the order of endpoints.ts. `who` is the actor the access rule
    // allows; `owned` rows belong to customer A; `req` builds the success request from ctx.res.
    const row = (method, path, who, ok, req = () => ({}), owned = false) => ({ method, path, who, ok, req, owned }); // prettier-ignore
    const p = (suffix) => (ctx) => ({ path: suffix(ctx.res) });
    const ROWS = [
        row('GET', '/auth/csrf', 'anon', 200),
        row('GET', '/auth/me', 'a', 200),
        row('POST', '/auth/sign-in', 'anon', 200, (ctx) => ({
            body: { email: ctx.signIn, password: PASSWORD },
        })),
        row('POST', '/auth/lookup', 'anon', 200, (ctx) => ({ body: { email: ctx.signIn } })),
        row('POST', '/auth/register', 'anon', 201, () => ({ body: { firstName: 'New', lastName: 'Person', email: `contract-new-${randomBytes(4).toString('hex')}@example.com`, password: PASSWORD } })), // prettier-ignore
        row('POST', '/auth/sign-out', 'anon', 200),
        row('POST', '/auth/forgot-password', 'anon', 200, (ctx) => ({
            body: { email: ctx.signIn },
        })),
        row('POST', '/auth/reset-password', 'anon', 200, (ctx) => ({ body: { token: ctx.resetToken, password: 'AnotherPass456!' } })), // prettier-ignore
        row('GET', '/account/profile', 'a', 200),
        row('PATCH', '/account/profile', 'a', 200, () => ({
            body: { firstName: 'Ana', lastName: 'Reyes', city: 'Makati' },
        })),
        row('POST', '/account/profile/photo', 'a', 200, () => ({ body: photoForm() })),
        row('GET', '/events', 'anon', 200),
        row('GET', '/events/search', 'anon', 200),
        row('GET', '/events/pick', 'anon', 200),
        row('GET', '/events/:id', 'anon', 200, () => ({ path: `${V1}/events/${H}` })),
        row('POST', '/holds', 'a', 201, () => ({
            body: { eventId: H, lines: [{ tierId: 'ga', qty: 1 }] },
        })),
        row(
            'GET',
            '/holds/:id',
            'a',
            200,
            p((r) => `${V1}/holds/${r.holdGet}`),
            true,
        ),
        row(
            'PUT',
            '/holds/:id',
            'a',
            200,
            (ctx) => ({ path: `${V1}/holds/${ctx.res.holdPut}`, body: { lines: MIXED } }),
            true,
        ),
        row(
            'DELETE',
            '/holds/:id',
            'a',
            204,
            p((r) => `${V1}/holds/${r.holdDelete}`),
            true,
        ),
        row(
            'GET',
            '/holds/:id/payment-options',
            'a',
            200,
            p((r) => `${V1}/holds/${r.holdOptions}/payment-options`),
            true,
        ),
        row(
            'POST',
            '/holds/:id/payments',
            'a',
            201,
            (ctx) => ({ path: `${V1}/holds/${ctx.res.holdPay}/payments`, body: CARD }),
            true,
        ),
        row(
            'GET',
            '/payments/:id',
            'a',
            200,
            p((r) => `${V1}/payments/${r.payment}`),
            true,
        ),
        row('POST', '/enquiries', 'a', 201, () => ({ body: { eventId: EVENT_IDS.enquire, tierId: 'skybox', partySize: 4, occasion: 'friends', company: '', mobile: '0917 555 0142', notes: '', newsOptIn: false } })), // prettier-ignore
        row('GET', '/bookings', 'a', 200),
        row(
            'GET',
            '/bookings/:id',
            'a',
            200,
            p((r) => `${V1}/bookings/${r.bookingRead}`),
            true,
        ),
        row(
            'POST',
            '/bookings/:id/cancel',
            'a',
            200,
            p((r) => `${V1}/bookings/${r.bookingCancel}/cancel`),
            true,
        ),
        row('GET', '/admin/events', 'admin', 200),
        row('POST', '/admin/events', 'admin', 201),
        row('GET', '/admin/events/pick', 'admin', 200),
        row('GET', '/admin/events/:id', 'admin', 200, () => ({ path: `${V1}/admin/events/${H}` })),
        row('PATCH', '/admin/events/:id', 'admin', 200, (ctx) => ({
            path: `${V1}/admin/events/${ctx.res.draftPatch}`,
            body: { title: 'Renamed Night' },
        })),
        row(
            'POST',
            '/admin/events/:id/publish',
            'admin',
            200,
            p((r) => `${V1}/admin/events/${r.draftPublish}/publish`),
        ),
        row(
            'POST',
            '/admin/events/:id/cancel',
            'admin',
            200,
            p((r) => `${V1}/admin/events/${r.draftCancel}/cancel`),
        ),
        row('GET', '/admin/bookings', 'admin', 200),
        row('GET', '/admin/bookings/export', 'admin', 200),
        row(
            'GET',
            '/admin/bookings/:id',
            'admin',
            200,
            p((r) => `${V1}/admin/bookings/${r.bookingRead}`),
        ),
        row('GET', '/admin/refunds', 'admin', 200),
        row(
            'POST',
            '/admin/refunds/:id/retry',
            'admin',
            200,
            p((r) => `${V1}/admin/refunds/${r.refundRef}/retry`),
        ),
        row('GET', '/admin/enquiries', 'admin', 200),
        row(
            'GET',
            '/admin/enquiries/:id',
            'admin',
            200,
            p((r) => `${V1}/admin/enquiries/${r.enquiryRef}`),
        ),
        row('POST', '/admin/enquiries/:id/replies', 'admin', 201, (ctx) => ({ path: `${V1}/admin/enquiries/${ctx.res.enquiryRef}/replies`, body: { message: 'Thank you for asking.' } })), // prettier-ignore
    ];

    const fresh = (ctx) => new Browser(ctx.origin);
    const actor = (ctx, who) => (who === 'a' ? ctx.a : who === 'admin' ? ctx.admin : fresh(ctx));
    const call = (browser, r, req, options = {}) => browser.request(r.method, req.path ?? `${V1}${r.path}`, req.body, options); // prettier-ignore

    // Makes a paid booking through the API (hold, card payment, read) and returns its reference
    async function paidBooking(ctx, lines) {
        const hold = await ctx.a.request('POST', `${V1}/holds`, { eventId: H, lines });
        const pay = await ctx.a.request(
            'POST',
            `${V1}/holds/${hold.body?.hold?.id}/payments`,
            CARD,
        );
        const read = await ctx.a.request('GET', `${V1}/payments/${pay.body?.payment?.id}`);
        return { ref: read.body?.payment?.bookingRef, payment: pay.body?.payment?.id };
    }
    const newHold = async (ctx, qty = 1) =>
        (await ctx.a.request('POST', `${V1}/holds`, { eventId: H, lines: [{ tierId: 'ga', qty }] })).body?.hold?.id; // prettier-ignore
    const draft = async (ctx, publish) => {
        const made = await ctx.admin.request('POST', `${V1}/admin/events`);
        const id = made.body?.event?.id;
        await ctx.admin.request('PATCH', `${V1}/admin/events/${id}`, eventBody());
        if (publish) await ctx.admin.request('POST', `${V1}/admin/events/${id}/publish`);
        return id;
    };

    const matrixStep = (r) => ({
        name: `${r.method} ${r.path}`,
        custom: async (ctx) => {
            const req = r.req(ctx);
            const cells = {};
            const note = (key, res, expected) => {
                cells[key] = { expected, status: res.status, ok: res.status === expected };
            };
            if (r.who !== 'anon') {
                note('anon', await call(fresh(ctx), r, req), 401);
            }
            if (r.who === 'admin') note('customerDenied', await call(ctx.a, r, req), 403);
            if (r.owned) note('otherCustomer', await call(ctx.b, r, req), 404);
            if (r.method !== 'GET') {
                note('noCsrf', await call(actor(ctx, r.who), r, req, { csrf: 'none' }), 403);
            }
            // The success call comes last: some of them use a row up (a cancel, a delete)
            const res = await call(actor(ctx, r.who), r, req);
            note('success', res, r.ok);
            const body = res.body;
            const leaks = JSON.stringify(body ?? '') + (typeof body === 'string' ? body : '');
            cells.noInternals = {
                ok: !/node_modules|MongoServerError|\bat .*\.m?[jt]s:\d+/.test(leaks),
            };
            ctx.matrix.push({ pair: `${r.method} ${r.path}`, access: r.who === 'anon' ? 'public' : r.who === 'a' ? 'signedIn' : 'admin', ...cells }); // prettier-ignore
            const bad = Object.entries(cells).filter(([, c]) => !c.ok);
            return {
                ok: bad.length === 0,
                detail: bad
                    .map(([k, c]) => `${k}: expected ${c.expected}, got ${c.status}`)
                    .join('; '),
            };
        },
    });

    return {
        about: 'every one of the 41 v1 pairs of the page as a visitor, customer, other customer, admin and a browser with no CSRF token (fake provider); writes contract-matrix.json with 41 rows',
        steps: [
            {
                name: 'setup: events, three signed-in browsers, a registered user, a planted reset token, one paid booking to read, one to cancel, one failed refund, holds, payment, enquiry and drafts',
                custom: async (ctx) => {
                    ctx.origin = ctx.browser.origin;
                    ctx.matrix = [];
                    await withVerifyDb(async (db) => {
                        await seedEvents(db);
                        await resetPaymentData(db);
                        await db.collection('events').insertOne(buildHoldsEvent());
                        await db.collection('enquiries').deleteMany({});
                        await db.collection('passwordResets').deleteMany({});
                    });
                    ctx.a = new Browser(ctx.origin);
                    ctx.b = new Browser(ctx.origin);
                    ctx.admin = new Browser(ctx.origin);
                    await signInAs(ctx.a, 'contract-a@example.com');
                    await signInAs(ctx.b, 'contract-b@example.com');
                    await signInAs(ctx.admin, 'contract-admin@example.com', { admin: true });
                    // A user who can sign in with a password, and a planted reset link for the reset row
                    ctx.signIn = `contract-signin-${randomBytes(3).toString('hex')}@example.com`;
                    const reg = await fresh(ctx).request('POST', `${V1}/auth/register`, { firstName: 'Sign', lastName: 'In', email: ctx.signIn, password: PASSWORD }); // prettier-ignore
                    ctx.resetToken = randomBytes(32).toString('base64url');
                    await withVerifyDb(async (db) => {
                        const user = await db.collection('users').findOne({ email: ctx.signIn });
                        await db.collection('passwordResets').insertOne({
                            userId: user._id,
                            tokenHash: createHash('sha256').update(ctx.resetToken).digest('hex'),
                            expiresAt: new Date(Date.now() + 30 * 60_000), usedAt: null, createdAt: new Date(),
                        }); // prettier-ignore
                    });
                    const read = await paidBooking(ctx, MIXED);
                    const cancel = await paidBooking(ctx, [{ tierId: 'ga', qty: 1 }]);
                    const refunded = await paidBooking(ctx, [{ tierId: 'ga', qty: 1 }]);
                    // A cancelled booking whose refund failed, as the retry row needs it
                    await withVerifyDb(async (db) => {
                        const booking = await db
                            .collection('bookings')
                            .findOne({ ref: refunded.ref });
                        const payment = await db
                            .collection('payments')
                            .findOne({ _id: booking.paymentId });
                        const at = new Date(Date.now() - 10 * 60_000);
                        await db.collection('bookings').updateOne({ ref: refunded.ref }, { $set: { status: 'cancelled', cancelledAt: at, refund: { status: 'failed', amountCentavos: payment.amountCentavos, reason: 'buyer_cancel', updatedAt: at, attempts: 1, paymentId: payment._id, idempotencyKey: `refund-${payment.ref}-1` } } }); // prettier-ignore
                    });
                    const enquiry = await ctx.a.request('POST', `${V1}/enquiries`, { eventId: EVENT_IDS.enquire, tierId: 'skybox', partySize: 4, occasion: 'friends', company: '', mobile: '0917 555 0142', notes: '', newsOptIn: false }); // prettier-ignore
                    const enquiryRef = (await ctx.admin.request('GET', `${V1}/admin/enquiries`))
                        .body?.items?.[0]?.ref;
                    const payHold = await newHold(ctx);
                    const payRead = await paidBooking(ctx, [{ tierId: 'ga', qty: 1 }]);
                    ctx.res = {
                        holdGet: await newHold(ctx), holdPut: await newHold(ctx), holdDelete: await newHold(ctx),
                        holdOptions: await newHold(ctx), holdPay: payHold, payment: payRead.payment,
                        bookingRead: read.ref, bookingCancel: cancel.ref, refundRef: refunded.ref, enquiryRef,
                        draftPatch: await draft(ctx, false), draftPublish: await draft(ctx, false), draftCancel: await draft(ctx, true),
                    }; // prettier-ignore
                    const missing = Object.entries(ctx.res)
                        .filter(([, v]) => !v)
                        .map(([k]) => k);
                    return {
                        ok:
                            reg.status === 201 &&
                            enquiry.status === 201 &&
                            missing.length === 0 &&
                            Boolean(ctx.a.sid && ctx.b.sid && ctx.admin.sid),
                        detail: `register ${reg.status}, enquiry ${enquiry.status}, missing: ${missing.join(',') || 'none'}`,
                    };
                },
            },
            ...ROWS.map(matrixStep),
            {
                name: 'the flow covers exactly the 41 pairs of endpoints.ts (the file contract-check compares with the page)',
                custom: async (ctx, state) => {
                    const fixture = fixtureEndpoints(readFileSync(join(rootDir, 'src', 'tests', 'integration', 'contract', 'endpoints.ts'), 'utf8')); // prettier-ignore
                    const mine = ROWS.map((r) => `${r.method} ${r.path}`);
                    const theirs = fixture.map((e) => `${e.method} ${e.path}`);
                    const missing = theirs.filter((k) => !mine.includes(k));
                    const extra = mine.filter((k) => !theirs.includes(k));
                    const accessDiff = ROWS.filter((r) => {
                        const f = fixture.find((e) => e.method === r.method && e.path === r.path);
                        return f && (f.success !== r.ok || f.access !== (r.who === 'anon' ? 'public' : r.who === 'a' ? 'signedIn' : 'admin')); // prettier-ignore
                    }).map((r) => `${r.method} ${r.path}`);
                    const rows = ctx.matrix.length;
                    writeFileSync(
                        join(rootDir, state.evidence, 'contract-matrix.json'),
                        JSON.stringify({ revision: state.revision, at: new Date().toISOString(), rows, matrix: ctx.matrix }, null, 2) + '\n', // prettier-ignore
                    );
                    return {
                        ok:
                            rows === 41 &&
                            mine.length === 41 &&
                            missing.length === 0 &&
                            extra.length === 0 &&
                            accessDiff.length === 0,
                        detail: `matrix rows ${rows}, missing ${missing.join(',') || 'none'}, extra ${extra.join(',') || 'none'}, differing ${accessDiff.join(',') || 'none'}`, // prettier-ignore
                    };
                },
            },
            {
                name: 'cleanup: the verify database is given back as `flow events` expects it (no holds, payments, bookings, enquiries, reset links or photo files; the fixed events)',
                custom: async () => {
                    // The photo row stored a file; `flow profile` expects an empty photo folder
                    const photos = join(rootDir, '.verify', 'photos');
                    if (existsSync(photos)) {
                        for (const file of readdirSync(photos))
                            rmSync(join(photos, file), { force: true });
                    }
                    await withVerifyDb(async (db) => {
                        await resetPaymentData(db);
                        await db.collection('enquiries').deleteMany({});
                        await db.collection('passwordResets').deleteMany({});
                        await db.collection('users').deleteMany({ email: /^contract-/ });
                        await seedEvents(db);
                    });
                    return { ok: true };
                },
            },
        ],
    };
}
