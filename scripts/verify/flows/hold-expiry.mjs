// verify-hh flow `hold-expiry` (EBS-62): the expiry timer of the API process ends overdue holds.
// Seeds the Verify Holds event (GA 100, VIP 50), empties the holds of the verify database, and a
// customer makes three holds: one that is backdated past its deadline (the timer must end it), one
// that stays live, and one that is marked paid in the database and backdated (the timer must leave
// it alone). Then it waits (at most 75 s, the timer runs every 30 s) until the hold is `expired`,
// and drives the routes on it: GET shows `expired`, PUT is 410, DELETE is 204 and returns no more
// stock. Last it reads the server log (the timer logged the count, no personal data) and removes the
// holds and the extra event again.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { sleep } from '../core.mjs';
import { EVENT_IDS, buildHoldsEvent } from '../fixtures/events.mjs';
import { seedEvents } from './events.mjs';
import { resetHolds } from './holds.mjs';

const { ObjectId } = mongoose.mongo;

const BASE = '/api/v1/holds';
const GONE = 'This hold has ended.';
const H = EVENT_IDS.holds;
const WAIT_MS = 75_000;
const TTL_SECONDS = 30 * 24 * 60 * 60;
const SENTINEL_EMAIL = 'verify-cust@example.com';

const tierOf = (b, id) => b?.tiers?.find((t) => t.id === id);
const lines = (...pairs) => ({
    eventId: H,
    lines: pairs.map(([tierId, qty]) => ({ tierId, qty })),
});
const oid = (db, id) => db.collection('holds').findOne({ _id: id });

export function holdExpiryFlow({ withVerifyDb, signInAs, Browser, rootDir }) {
    const hold = (name, body, key) => ({
        name,
        route: `POST ${BASE}`,
        request: () => ['POST', BASE, body, {}, { browser: 'cust' }],
        status: 201,
        check: (b, ctx) => {
            ctx[key] = b?.hold?.id;
            return b?.hold?.status === 'active';
        },
    });
    const stock = (name, expected) => ({
        name,
        route: 'GET /api/v1/events/:id',
        request: () => ['GET', `/api/v1/events/${H}`, undefined, {}, { browser: 'anon' }],
        status: 200,
        check: (b) =>
            tierOf(b, 'ga')?.remaining === expected.ga &&
            tierOf(b, 'vip')?.remaining === expected.vip,
    });
    const on = (method, name, key, body, status, check) => ({
        name,
        route: `${method} ${BASE}/:id`,
        request: (ctx) => [method, `${BASE}/${ctx[key]}`, body, {}, { browser: 'cust' }],
        status,
        check,
    });

    return {
        about: 'Hold expiry: three holds (one backdated, one live, one paid and backdated), the timer ends only the overdue one within 75 s, GET shows expired, PUT 410, DELETE 204 without a second stock return, endedAt set, the 30-day TTL index, stock conserved, the log has the count and no personal data',
        after: (state) => {
            const file = join(rootDir, state.processes.app.log);
            const log = readFileSync(file, 'utf8').replace(
                new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'),
                '',
            );
            return [
                {
                    step: 'server log: the timer logged "Hold expiry: 1 expired"',
                    ok: /Hold expiry: 1 expired/.test(log),
                    detail: 'line not found',
                },
                {
                    step: 'server log: no purchaser e-mail or hold failure lines',
                    ok:
                        !log.includes(SENTINEL_EMAIL) &&
                        !/Hold expiry failed|Hold expiry run failed/.test(log),
                    detail: 'found the purchaser e-mail or a failure line',
                },
            ];
        },
        steps: [
            {
                name: 'seed the verify database (21 events + Verify Holds), empty the holds, sign in a customer',
                custom: async (ctx) => {
                    const { inserted } = await withVerifyDb(async (db) => {
                        const seeded = await seedEvents(db);
                        await resetHolds(db);
                        await db.collection('events').insertOne(buildHoldsEvent());
                        return seeded;
                    });
                    ctx.cust = new Browser(ctx.browser.origin);
                    ctx.anon = new Browser(ctx.browser.origin);
                    await signInAs(ctx.cust, SENTINEL_EMAIL);
                    return { ok: inserted === 21 && Boolean(ctx.cust.sid) };
                },
            },
            hold('hold 1 (GA 2): created, active', lines(['ga', 2]), 'h1'),
            hold('hold 2 (VIP 1): created, active, stays live', lines(['vip', 1]), 'h2'),
            hold('hold 3 (GA 1): created, active, will be marked paid', lines(['ga', 1]), 'h3'),
            stock('stock after 3 holds: GA 97, VIP 49', { ga: 97, vip: 49 }),
            {
                name: 'database: hold 1 backdated 2 minutes past its deadline; hold 3 marked paid (sold + 1) and backdated',
                custom: async (ctx) => {
                    const overdue = new Date(Date.now() - 2 * 60_000);
                    const one = await withVerifyDb(async (db) => {
                        const r1 = await db
                            .collection('holds')
                            .updateOne(
                                { _id: new ObjectId(ctx.h1) },
                                { $set: { expiresAt: overdue } },
                            );
                        const r3 = await db
                            .collection('holds')
                            .updateOne(
                                { _id: new ObjectId(ctx.h3) },
                                { $set: { expiresAt: overdue, status: 'paid' } },
                            );
                        const e = await db
                            .collection('events')
                            .updateOne(
                                { _id: buildHoldsEvent()._id, 'tiers.id': 'ga' },
                                { $inc: { 'tiers.$.sold': 1 } },
                            );
                        return r1.modifiedCount + r3.modifiedCount + e.modifiedCount;
                    });
                    ctx.backdatedAt = Date.now();
                    return { ok: one === 3, detail: `modified ${one} of 3` };
                },
            },
            {
                name: 'wait for the timer (every 30 s, at most 75 s): hold 1 becomes expired with endedAt',
                custom: async (ctx) => {
                    const until = Date.now() + WAIT_MS;
                    while (Date.now() < until) {
                        const doc = await withVerifyDb((db) => oid(db, new ObjectId(ctx.h1)));
                        if (doc?.status === 'expired') {
                            const seconds = Math.round((Date.now() - ctx.backdatedAt) / 1000);
                            return {
                                ok: doc.endedAt instanceof Date,
                                detail: `expired after ${seconds} s, endedAt set: ${doc.endedAt instanceof Date}`,
                            };
                        }
                        await sleep(2000);
                    }
                    return { ok: false, detail: 'hold 1 was still active after 75 s' };
                },
            },
            on(
                'GET',
                'read hold 1: 200, status expired',
                'h1',
                undefined,
                200,
                (b) => b?.hold?.status === 'expired',
            ),
            on(
                'PUT',
                'change hold 1: 410',
                'h1',
                { lines: [{ tierId: 'ga', qty: 1 }] },
                410,
                (b) => b?.message === GONE,
            ),
            on('DELETE', 'release hold 1: 204, nothing more to return', 'h1', undefined, 204),
            stock('stock: GA 99 (hold 1 back once; hold 3 is sold), VIP 49 (hold 2 still held)', {
                ga: 99,
                vip: 49,
            }),
            on(
                'GET',
                'read hold 2: 200, still active',
                'h2',
                undefined,
                200,
                (b) => b?.hold?.status === 'active',
            ),
            {
                name: 'database: hold 2 active and hold 3 paid have no endedAt, stock is conserved, nothing was paid or booked, and endedAt_1 is a 30-day partial TTL index',
                custom: async (ctx) => {
                    const r = await withVerifyDb(async (db) => {
                        const h = Object.fromEntries(
                            await Promise.all(
                                ['h1', 'h2', 'h3'].map(async (k) => [
                                    k,
                                    await oid(db, new ObjectId(ctx[k])),
                                ]),
                            ),
                        );
                        const event = await db
                            .collection('events')
                            .findOne({ _id: buildHoldsEvent()._id });
                        const active = (
                            await db.collection('holds').find({ status: 'active' }).toArray()
                        ).flatMap((x) => x.items);
                        const held = (id) =>
                            active.filter((l) => l.tierId === id).reduce((n, l) => n + l.qty, 0);
                        const conserved = event.tiers.every(
                            (t) => t.sold + held(t.id) + t.remaining === t.quantity,
                        );
                        const index = (await db.collection('holds').listIndexes().toArray()).find(
                            (i) => i.name === 'endedAt_1',
                        );
                        const other =
                            (await db.collection('payments').countDocuments()) +
                            (await db.collection('bookings').countDocuments());
                        return { h, conserved, index, other };
                    });
                    const { h, conserved, index, other } = r;
                    const ok = h.h1.status === 'expired' && h.h1.endedAt instanceof Date;
                    return {
                        ok:
                            ok &&
                            h.h2.status === 'active' &&
                            !('endedAt' in h.h2) &&
                            h.h3.status === 'paid' &&
                            !('endedAt' in h.h3) &&
                            conserved &&
                            other === 0 &&
                            index?.expireAfterSeconds === TTL_SECONDS &&
                            JSON.stringify(index?.partialFilterExpression) ===
                                JSON.stringify({ status: { $in: ['expired', 'released'] } }),
                        detail: JSON.stringify({
                            h1: h.h1.status,
                            h2: h.h2.status,
                            h3: h.h3.status,
                            conserved,
                            other,
                            ttl: index?.expireAfterSeconds,
                        }),
                    };
                },
            },
            {
                name: 'clean up: remove the holds and the Verify Holds event, so the other flows start clean',
                custom: async () => {
                    const left = await withVerifyDb(async (db) => {
                        await resetHolds(db);
                        await db.collection('events').deleteOne({ _id: buildHoldsEvent()._id });
                        return db.collection('holds').countDocuments();
                    });
                    return { ok: left === 0, detail: `${left} holds left` };
                },
            },
        ],
    };
}
