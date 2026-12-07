// EBS-69, acceptance 4: competing HTTP requests against one event. After every race the stock
// invariant of statechart rules 1-2 holds (`expectConserved`: sold + held + remaining = quantity, and
// remaining is never below 0 or above the quantity). Single-rule races that exist per module are cited,
// not copied: holds/tests/{holdConcurrency,expiryRaces}, payments/tests/statechart,
// bookings/tests/{cancelConcurrency,eventCancelRaces}, refunds/tests/retryConcurrency.
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { buildTier } from '../fixtures/index.js';
import { signedInClient } from '../../mods/auth/tests/auth.helpers.js';
import { holdsService } from '../../mods/holds/service/index.js';
import { expectConserved, tierCounts } from '../../mods/holds/tests/holds.helpers.js';
import {
    createdHold,
    holdBuyer,
    insertHoldEvent,
    postHold,
    single,
    vipTier,
    withLines,
} from '../../mods/holds/tests/holdRoutes.helpers.js';
import { resumeEventCancels } from '../../mods/bookings/service/index.js';
import { paidOrder, postCancel } from '../../mods/bookings/tests/cancel.helpers.js';
import { postEventCancel } from '../../mods/bookings/tests/eventCancel.helpers.js';
import { adminClient } from '../../mods/events/tests/admin.helpers.js';
import {
    CARD,
    bookingDocs,
    paymentDocs,
    paymentOfBody,
    readPayment,
    startPay,
} from '../../mods/payments/tests/payments.helpers.js';
import { paymentsService } from '../../mods/payments/service/index.js';
import { refundsService, waitForRefundSends } from '../../mods/refunds/service/index.js';
import { postRetry, refundOf, useRefundKit } from '../../mods/refunds/tests/refunds.helpers.js';

const kit = useRefundKit();
const HOLDS = '/api/v1/holds';
const oid = (id: string): mongoose.Types.ObjectId => new mongoose.Types.ObjectId(id);
const overdue = (id: string): Promise<unknown> =>
    mongoose.connection
        .collection('holds')
        .updateOne({ _id: oid(id) }, { $set: { expiresAt: new Date(Date.now() - 1000) } });

// What the timers do after a crash or a race: settle payments, finish event cancels, send refunds
async function timersRun(): Promise<void> {
    await paymentsService.reconcilePayments({ staleAfterMs: -1_000, noRefGraceMs: -1_000 });
    await holdsService.expireOverdue();
    await resumeEventCancels();
    await waitForRefundSends();
    await refundsService.reconcile({ staleAfterMs: -1_000 });
    await waitForRefundSends();
}

// Rules 1-2 and the booking/refund counts that must hold once everything has settled
async function expectSettled(eventId: mongoose.Types.ObjectId): Promise<void> {
    await expectConserved(eventId);
    const event = await mongoose.connection.collection('events').findOne({ _id: eventId });
    const confirmed = (await bookingDocs()).filter(
        (b) =>
            b.status === 'confirmed' && String((b.event as { id: unknown }).id) === String(eventId),
    );
    for (const tier of (event?.tiers ?? []) as {
        id: string;
        sold: number;
        quantity: number;
        remaining: number;
    }[]) {
        const soldByBookings = confirmed
            .flatMap((b) => b.items as { tierId: string; qty: number }[])
            .filter((line) => line.tierId === tier.id)
            .reduce((n, line) => n + line.qty, 0);
        expect(tier.sold, `sold of tier ${tier.id}`).toBe(soldByBookings);
        expect(tier.remaining).toBeGreaterThanOrEqual(0);
        expect(tier.remaining).toBeLessThanOrEqual(tier.quantity);
    }
    // At most one booking per hold and per payment
    const bookings = await bookingDocs();
    expect(new Set(bookings.map((b) => String(b.holdId))).size).toBe(bookings.length);
    expect(new Set(bookings.map((b) => String(b.paymentId))).size).toBe(bookings.length);
    // One provider refund per idempotency key, and no more money going back than bookings with a
    // refund intent (a retry after a failed refund is a new key; the failed one returned nothing)
    const keys = kit.fake.calls
        .filter((c) => c.op === 'refund')
        .map((c) => (c.arg as { idempotencyKey: string }).idempotencyKey);
    expect(kit.fake.refunds).toHaveLength(new Set(keys).size);
    const returned = kit.fake.refunds.filter((r) => r.status !== 'failed');
    expect(returned.length).toBeLessThanOrEqual(bookings.filter((b) => b.refund).length);
    // Every refund names a succeeded payment (rule 5)
    const payments = await paymentDocs();
    for (const b of bookings.filter((x) => x.refund)) {
        const payment = payments.find((p) => String(p._id) === String(b.paymentId));
        expect(payment?.status).toBe('succeeded');
    }
}

describe('no oversell', () => {
    it('10 buyers race for the last 3 tickets: exactly 3 holds, 7 refusals, nothing below 0', async () => {
        const event = await insertHoldEvent({ tiers: [buildTier({ quantity: 3 })] });
        const buyers = await Promise.all(Array.from({ length: 10 }, () => holdBuyer()));

        const responses = await Promise.all(
            buyers.map((b) => postHold(b.client, single(event, 'ga', 1))),
        );

        expect(responses.filter((r) => r.status === 201)).toHaveLength(3);
        const refused = responses.filter((r) => r.status !== 201);
        expect(refused).toHaveLength(7);
        for (const r of refused) expect(r.status).toBe(409);
        expect((await tierCounts(event._id)).ga).toMatchObject({ sold: 0, remaining: 0 });
        await expectConserved(event._id);

        // The three holders pay at once: three bookings, sold 3, still nothing oversold
        const holders = responses
            .map((r, i) => ({ r, b: buyers[i]! }))
            .filter(({ r }) => r.status === 201);
        await Promise.all(
            holders.map(async ({ r, b }) => {
                const hold = (r.body as { hold: { id: string } }).hold;
                const payment = paymentOfBody(await startPay(b.client, hold.id, CARD).expect(201));
                await readPayment(b.client, payment.id).expect(200);
            }),
        );
        expect((await tierCounts(event._id)).ga).toMatchObject({ sold: 3, remaining: 0 });
        expect(await bookingDocs()).toHaveLength(3);
        await expectSettled(event._id);
    });

    it('one buyer asking for 6 and 6 buyers asking for 1 at once, on 5 tickets: never more than 5 held', async () => {
        const event = await insertHoldEvent({ tiers: [buildTier({ quantity: 5 })] });
        const buyers = await Promise.all(Array.from({ length: 7 }, () => holdBuyer()));

        const responses = await Promise.all([
            postHold(buyers[0]!.client, single(event, 'ga', 6)),
            ...buyers.slice(1).map((b) => postHold(b.client, single(event, 'ga', 1))),
        ]);

        const held = responses
            .filter((r) => r.status === 201)
            .reduce((n, r) => n + (r.body as { hold: { qty: number } }).hold.qty, 0);
        expect(held).toBeLessThanOrEqual(5);
        expect((await tierCounts(event._id)).ga?.remaining).toBe(5 - held);
        await expectConserved(event._id);
    });
});

describe('mixed-tier updates roll back as a whole', () => {
    it('a PUT whose second line lacks stock leaves both lines of the hold and the stock as they were', async () => {
        const event = await insertHoldEvent({ tiers: [buildTier(), vipTier({ quantity: 2 })] });
        const a = await holdBuyer();
        const b = await holdBuyer();
        const hold = await createdHold(a.client, single(event, 'ga', 2));
        await createdHold(b.client, single(event, 'vip', 2)); // takes all the VIP seats
        const before = await tierCounts(event._id);

        const res = await a.client.put(`${HOLDS}/${hold.id}`).send({
            lines: [
                { tierId: 'ga', qty: 3 },
                { tierId: 'vip', qty: 1 },
            ],
        });

        expect(res.status).toBe(409);
        expect(await tierCounts(event._id)).toEqual(before);
        const stored = await mongoose.connection.collection('holds').findOne({ _id: oid(hold.id) });
        expect(stored?.items).toEqual([expect.objectContaining({ tierId: 'ga', qty: 2 })]);
        await expectConserved(event._id);
    });

    it('two buyers move to [GA 2, the last VIP] at once: one 200, one 409, the loser keeps GA 1', async () => {
        const event = await insertHoldEvent({ tiers: [buildTier(), vipTier({ quantity: 1 })] });
        const buyers = [await holdBuyer(), await holdBuyer()];
        const holds = await Promise.all(
            buyers.map((b) => createdHold(b.client, single(event, 'ga', 1))),
        );

        const results = await Promise.all(
            buyers.map((b, i) =>
                b.client.put(`${HOLDS}/${holds[i]!.id}`).send({
                    lines: [
                        { tierId: 'ga', qty: 2 },
                        { tierId: 'vip', qty: 1 },
                    ],
                }),
            ),
        );

        expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
        const loser = results.findIndex((r) => r.status === 409);
        const stored = await mongoose.connection
            .collection('holds')
            .findOne({ _id: oid(holds[loser]!.id) });
        expect(stored?.items).toEqual([expect.objectContaining({ tierId: 'ga', qty: 1 })]);
        expect((await tierCounts(event._id)).vip).toMatchObject({ remaining: 0 });
        expect((await tierCounts(event._id)).ga).toMatchObject({ remaining: 100 - 3 });
        await expectConserved(event._id);
    });

    it('a PUT that would make 7 tickets in total is 422 and changes nothing (the order limit holds with the stock)', async () => {
        const event = await insertHoldEvent();
        const a = await holdBuyer();
        const hold = await createdHold(a.client, withLines(event, [{ tierId: 'ga', qty: 3 }]));
        const before = await tierCounts(event._id);

        const res = await a.client.put(`${HOLDS}/${hold.id}`).send({
            lines: [
                { tierId: 'ga', qty: 4 },
                { tierId: 'vip', qty: 3 },
            ],
        });

        expect(res.status).toBe(422);
        expect(await tierCounts(event._id)).toEqual(before);
    });
});

describe('one hold, three ways out at once', () => {
    it('expiry timer, DELETE and event cancel on one overdue hold: the stock comes back once (5 rounds)', async () => {
        const admin = await adminClient();
        for (let round = 0; round < 5; round += 1) {
            const event = await insertHoldEvent();
            const buyer = await holdBuyer();
            const hold = await createdHold(
                buyer.client,
                withLines(event, [
                    { tierId: 'ga', qty: 3 },
                    { tierId: 'vip', qty: 1 },
                ]),
            );
            await overdue(hold.id);

            const [scan, del, cancel] = await Promise.all([
                holdsService.expireOverdue(),
                buyer.client.delete(`${HOLDS}/${hold.id}`),
                postEventCancel(admin, event._id),
            ]);
            await timersRun();

            expect(scan.failed).toBe(0);
            expect([204, 404, 410]).toContain(del.status);
            expect([200, 409]).toContain(cancel.status);
            expect(await tierCounts(event._id)).toMatchObject({
                ga: { sold: 0, remaining: 100 },
                vip: { sold: 0, remaining: 50 },
            });
            const stored = await mongoose.connection
                .collection('holds')
                .findOne({ _id: oid(hold.id) });
            expect(['expired', 'released', 'cancelled']).toContain(stored?.status);
            expect(stored?.endedAt).toBeInstanceOf(Date);
            await expectSettled(event._id);
        }
    });
});

describe('payment, expiry, event cancel and customer cancel together', () => {
    it('settles with stock whole, at most one booking per hold and one refund per payment (4 rounds)', async () => {
        const admin = await adminClient();
        for (let round = 0; round < 4; round += 1) {
            const event = await insertHoldEvent({ pick: true });
            const paid = await paidOrder([{ tierId: 'ga', qty: 2 }], await holdBuyer(), event);
            const racer = await holdBuyer();
            const hold = await createdHold(racer.client, single(event, 'ga', 2));
            if (round % 2 === 1) await overdue(hold.id);

            const results = await Promise.all([
                startPay(racer.client, hold.id, CARD),
                holdsService.expireOverdue(),
                postEventCancel(admin, event._id),
                postCancel(paid.buyer.client, paid.ref),
            ]);
            await timersRun();
            // The racing buyer reads the payment, as the client does while it polls
            const started = results[0] as { status: number; body: unknown };
            if (started.status === 201) {
                await readPayment(racer.client, paymentOfBody(started).id);
            }
            await timersRun();

            expect([201, 404, 409, 410]).toContain(started.status);
            expect([200, 409]).toContain((results[2] as { status: number }).status);
            expect([200, 409]).toContain((results[3] as { status: number }).status);
            // The event is cancelled: every booking of it ends cancelled (or failed with a refund) and
            // all the stock is back
            const stored = await mongoose.connection
                .collection('events')
                .findOne({ _id: event._id });
            expect(stored?.status).toBe('cancelled');
            const alive = (await bookingDocs()).filter((b) => b.status === 'confirmed');
            expect(alive).toEqual([]);
            expect(await tierCounts(event._id)).toMatchObject({ ga: { sold: 0, remaining: 100 } });
            await expectSettled(event._id);
        }
    });
});

describe('concurrent refund retries', () => {
    it('5 admins press retry on one failed refund: one 200, four 409, one provider call for the retry', async () => {
        kit.fake.failNextRefund(1);
        const order = await paidOrder();
        await postCancel(order.buyer.client, order.ref).expect(200);
        await waitForRefundSends();
        expect(await refundOf(order.ref)).toMatchObject({ status: 'failed', attempts: 1 });
        const callsBefore = kit.fake.calls.filter((c) => c.op === 'refund').length;
        const admins = await Promise.all(
            Array.from(
                { length: 5 },
                async (_, i) =>
                    (await signedInClient({ admin: true, email: `admin${i}@example.com` })).client,
            ),
        );

        const results = await Promise.all(admins.map((a) => postRetry(a, order.ref)));
        await waitForRefundSends();

        expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
        expect(kit.fake.calls.filter((c) => c.op === 'refund').length - callsBefore).toBe(1);
        expect(await refundOf(order.ref)).toMatchObject({ status: 'refunded', attempts: 2 });
        await expectSettled(order.event._id);
    });
});
