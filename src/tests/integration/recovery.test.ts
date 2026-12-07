// EBS-69, acceptance 5: restarts and unreliable provider notices. A "restart" here is a new app
// instance (the cookie and its session survive in MongoDB) followed by the first run of the timers
// (payment reconcile, hold expiry, refund reconcile) over what the old process left behind. Counts that
// must hold after every case: at most one booking per hold, at most one provider refund per
// idempotency key, rule 1 (stock) and rule 3 (hold paid <=> one confirmed booking). Per-rule cases
// live in payments/tests/{reconcile,statechart}, refunds/tests/{refundRecovery,retryConcurrency} and
// bookings/tests/{cancelRecovery,eventCancelRecovery}.
import type { Express } from 'express';
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../core/loaders/app.js';
import { holdsService, LEASE_MS } from '../../mods/holds/service/index.js';
import { expectConserved, tierCounts } from '../../mods/holds/tests/holds.helpers.js';
import {
    createdHold,
    holdBuyer,
    insertHoldEvent,
    single,
} from '../../mods/holds/tests/holdRoutes.helpers.js';
import { paidOrder, postCancel } from '../../mods/bookings/tests/cancel.helpers.js';
import { paymentsService } from '../../mods/payments/service/index.js';
import {
    CARD,
    NOW_ALL,
    bookingDocs,
    checkout,
    holdDoc,
    paymentDoc,
    paymentOfBody,
    readPayment,
    setHold,
    startPay,
    waitForMail,
} from '../../mods/payments/tests/payments.helpers.js';
import { refundsService, waitForRefundSends } from '../../mods/refunds/service/index.js';
import { refundCase, refundOf, useRefundKit } from '../../mods/refunds/tests/refunds.helpers.js';
import { SessionClient } from '../sessionClient.js';

const kit = useRefundKit();
const PENDING = { method: 'card', token: 'tok_test_pending_1' };

// The same browser, talking to a new process: its cookie and token are all it has
const restart = (old: SessionClient): { app: Express; client: SessionClient } => {
    const app = createApp();
    const client = new SessionClient(app);
    client.cookie = old.cookie;
    client.token = old.token;
    return { app, client };
};

const providerIdOf = async (id: string): Promise<string> =>
    String((await paymentDoc(id))?.providerPaymentId);

// Rule 3 and the counts of this file, for one event
async function expectAccounted(eventId: mongoose.Types.ObjectId): Promise<void> {
    await expectConserved(eventId);
    const bookings = await bookingDocs();
    expect(new Set(bookings.map((b) => String(b.holdId))).size).toBe(bookings.length);
    const holds = await mongoose.connection.collection('holds').find({ eventId }).toArray();
    for (const hold of holds) {
        // A booking of a paid hold is confirmed, or cancelled later (a cancel keeps the hold paid);
        // a `failed` one is the record of a late payment on an ended hold
        const made = bookings.filter(
            (b) =>
                String(b.holdId) === String(hold._id) &&
                (b.status === 'confirmed' || b.status === 'cancelled'),
        );
        expect(hold.status === 'paid', `hold ${String(hold._id)} paid <=> one booking`).toBe(
            made.length === 1,
        );
        expect(made.length).toBeLessThanOrEqual(1);
    }
    const keys = kit.fake.calls
        .filter((c) => c.op === 'refund')
        .map((c) => (c.arg as { idempotencyKey: string }).idempotencyKey);
    expect(kit.fake.refunds).toHaveLength(new Set(keys).size);
}

describe('a payment whose provider answer was lost', () => {
    it('is settled once by the first reconcile after the restart (two scans at once): one booking, one mail', async () => {
        const c = await checkout(2);
        kit.fake.searchable = false;
        kit.fake.failNextCalls('attach'); // the card may be charged; the answer never arrives
        const started = paymentOfBody(await startPay(c.buyer.client, c.hold.id, CARD).expect(201));
        expect(started.status).toBe('processing');
        expect(await bookingDocs()).toHaveLength(0);

        const { client } = restart(c.buyer.client);
        const scans = await Promise.all([
            paymentsService.reconcilePayments(NOW_ALL),
            paymentsService.reconcilePayments(NOW_ALL),
        ]);
        await waitForMail();

        expect(scans.reduce((n, s) => n + s.settled, 0)).toBe(1);
        expect(await paymentDoc(started.id)).toMatchObject({ status: 'succeeded' });
        expect(await bookingDocs()).toHaveLength(1);
        expect(kit.mailbox.messages).toHaveLength(1);
        const read = paymentOfBody(await readPayment(client, started.id).expect(200));
        expect(read).toMatchObject({ status: 'succeeded', bookingRef: expect.any(String) });
        await expectAccounted(c.event._id);
    });
});

describe('the same success told many times', () => {
    it('5 reads, 2 scans and a repeat settle make one booking, one mail, one sale', async () => {
        const c = await checkout(2);
        const started = paymentOfBody(await startPay(c.buyer.client, c.hold.id, CARD).expect(201));
        const copies = Array.from({ length: 5 }, () => c.buyer.client.copy());

        await Promise.all([
            ...copies.map((b) => readPayment(b, started.id)),
            paymentsService.reconcilePayments(NOW_ALL),
            paymentsService.reconcilePayments(NOW_ALL),
        ]);
        await waitForMail();
        await readPayment(c.buyer.client, started.id).expect(200);
        await paymentsService.reconcilePayments(NOW_ALL);
        await waitForMail();

        expect(await bookingDocs()).toHaveLength(1);
        expect(kit.mailbox.messages).toHaveLength(1);
        expect((await holdDoc(c.hold.id))?.status).toBe('paid');
        expect((await tierCounts(c.event._id)).ga).toMatchObject({ sold: 2, remaining: 98 });
        await expectAccounted(c.event._id);
    });
});

describe('notices out of order', () => {
    it('a "failed" after a "succeeded" does not take the booking back', async () => {
        const c = await checkout(2);
        const started = paymentOfBody(
            await startPay(c.buyer.client, c.hold.id, PENDING).expect(201),
        );
        const providerId = await providerIdOf(started.id);
        kit.fake.resolve(providerId, 'succeeded');
        const first = paymentOfBody(await readPayment(c.buyer.client, started.id).expect(200));
        await waitForMail();
        expect(first.status).toBe('succeeded');

        kit.fake.resolve(providerId, 'failed', 'card_declined'); // a stale, contradicting notice
        const later = paymentOfBody(await readPayment(c.buyer.client, started.id).expect(200));
        await paymentsService.reconcilePayments(NOW_ALL);

        expect(later).toMatchObject({ status: 'succeeded', bookingRef: first.bookingRef });
        expect(await bookingDocs()).toHaveLength(1);
        expect((await bookingDocs())[0]).toMatchObject({ status: 'confirmed' });
        expect((await holdDoc(c.hold.id))?.status).toBe('paid');
        expect((await tierCounts(c.event._id)).ga).toMatchObject({ sold: 2 });
        await expectAccounted(c.event._id);
    });

    it('a success after the hold ended is a refund intent (late_payment), never a confirmed booking; the refund is sent once', async () => {
        const c = await checkout(2);
        const started = paymentOfBody(
            await startPay(c.buyer.client, c.hold.id, PENDING).expect(201),
        );
        // Past the deadline and the 15-minute lease; the process restarts; the timer ends the hold
        await setHold(c.hold.id, { expiresAt: new Date(Date.now() - LEASE_MS - 60_000) });
        const { client } = restart(c.buyer.client);
        await holdsService.expireOverdue();
        expect((await holdDoc(c.hold.id))?.status).toBe('expired');
        const afterEnd = await tierCounts(c.event._id);

        kit.fake.resolve(await providerIdOf(started.id), 'succeeded');
        await readPayment(client, started.id).expect(200);
        await Promise.all([
            paymentsService.reconcilePayments(NOW_ALL),
            paymentsService.reconcilePayments(NOW_ALL),
        ]);
        await waitForMail();
        await Promise.all([
            refundsService.reconcile({ staleAfterMs: -1_000 }),
            refundsService.reconcile({ staleAfterMs: -1_000 }),
        ]);
        await waitForRefundSends();

        const bookings = await bookingDocs();
        expect(bookings).toHaveLength(1);
        expect(bookings[0]).toMatchObject({
            status: 'failed',
            refund: { status: 'refunded', reason: 'late_payment' },
        });
        expect(bookings[0]?.qrSecret).toBeUndefined();
        expect(kit.mailbox.messages).toHaveLength(0);
        expect(kit.fake.refunds).toHaveLength(1);
        expect(await tierCounts(c.event._id)).toEqual(afterEnd);
        await expectAccounted(c.event._id);
    });
});

describe('a refund that was waiting when the process stopped', () => {
    it('is sent once by the first refund scan after the restart (two scans at once)', async () => {
        const c = await refundCase(kit, { status: 'pending', attempts: 1 });
        restart((await holdBuyer()).client);

        await Promise.all([
            refundsService.reconcile({ staleAfterMs: -1_000 }),
            refundsService.reconcile({ staleAfterMs: -1_000 }),
        ]);
        await waitForRefundSends();
        await refundsService.reconcile({ staleAfterMs: -1_000 });
        await waitForRefundSends();

        // Two scans may both send the attempt; they send one idempotency key, so the provider
        // makes one refund
        const sent = kit.fake.calls.filter((x) => x.op === 'refund');
        expect(
            new Set(sent.map((x) => (x.arg as { idempotencyKey: string }).idempotencyKey)).size,
        ).toBe(1);
        expect(kit.fake.refunds).toHaveLength(1);
        expect(await refundOf(c.ref)).toMatchObject({ status: 'refunded', attempts: 1 });
    });

    it('is not sent twice when the provider applied it and the answer was lost: the same key finds the same refund', async () => {
        const order = await paidOrder();
        kit.fake.loseNextRefundAnswers(1);

        await postCancel(order.buyer.client, order.ref).expect(200);
        await waitForRefundSends();
        expect(kit.fake.refunds).toHaveLength(1); // applied, but we were never told
        restart(order.buyer.client);
        await refundsService.reconcile({ staleAfterMs: -1_000 });
        await waitForRefundSends();

        expect(kit.fake.refunds).toHaveLength(1);
        expect(await refundOf(order.ref)).toMatchObject({ status: 'refunded' });
        await expectAccounted(order.event._id);
    });
});

describe('a hold that ran out while the process was down', () => {
    it('returns its stock exactly once, however many scans run after the restart', async () => {
        const event = await insertHoldEvent();
        const buyer = await holdBuyer();
        const hold = await createdHold(buyer.client, single(event, 'ga', 3));
        expect((await tierCounts(event._id)).ga?.remaining).toBe(97);
        await setHold(hold.id, { expiresAt: new Date(Date.now() - 5 * 60_000) });
        const { client } = restart(buyer.client);

        const scans = await Promise.all([1, 2, 3].map(() => holdsService.expireOverdue()));
        await holdsService.expireOverdue();

        expect(scans.reduce((n, s) => n + s.expired, 0)).toBe(1);
        expect((await tierCounts(event._id)).ga).toMatchObject({ sold: 0, remaining: 100 });
        const read = await client.get(`/api/v1/holds/${hold.id}`).expect(200);
        expect((read.body as { hold: { status: string } }).hold.status).toBe('expired');
        await client
            .put(`/api/v1/holds/${hold.id}`)
            .send({ lines: [{ tierId: 'ga', qty: 1 }] })
            .expect(410);
        await expectAccounted(event._id);
    });
});
