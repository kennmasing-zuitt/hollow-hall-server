import { describe, expect, it, vi } from 'vitest';
import { bookingsService } from '../../bookings/service/index.js';
import { holdsService, LEASE_MS } from '../../holds/service/index.js';
import { expectConserved, tierCounts } from '../../holds/tests/holds.helpers.js';
import { insertHoldEvent } from '../../holds/tests/holdRoutes.helpers.js';
import { refundsService } from '../../refunds/service/index.js';
import { paymentsService } from '../service/index.js';
import {
    CARD,
    bookingDocs,
    checkout,
    createdHold,
    holdBuyer,
    holdDoc,
    paymentDoc,
    paymentDocs,
    paymentOfBody,
    readPayment,
    setHold,
    single,
    startPay,
    startedPayment,
    usePaymentKit,
    waitForMail,
} from './payments.helpers.js';

const kit = usePaymentKit();
const PENDING = { method: 'card', token: 'tok_test_pending_1' };
const providerIdOf = async (id: string): Promise<string> =>
    String((await paymentDoc(id))?.providerPaymentId);

// Statechart rules (be-loop/statechart/RULES.md), each driven with competing requests.

describe('rule 1 StockIsConserved: sold + held + remaining = capacity after every race', () => {
    it('start, success, failure, a late payment and expiry, in any order', async () => {
        const event = await insertHoldEvent();
        const buyers = await Promise.all([holdBuyer(), holdBuyer(), holdBuyer(), holdBuyer()]);
        const holds = await Promise.all(
            buyers.map((b, i) => createdHold(b.client, single(event, 'ga', i + 1))),
        );
        await expectConserved(event._id);

        const paid = await startPay(buyers[0]!.client, holds[0]!.id, CARD).expect(201);
        const failed = await startPay(buyers[1]!.client, holds[1]!.id, {
            method: 'card',
            token: 'tok_test_declined_1',
        }).expect(201);
        await startPay(buyers[2]!.client, holds[2]!.id, PENDING).expect(201);
        await Promise.all([
            readPayment(buyers[0]!.client, paymentOfBody(paid).id),
            readPayment(buyers[1]!.client, paymentOfBody(failed).id),
            // past the deadline but inside the 15-minute lease: processing holds stay
            holdsService.expireOverdue({ now: new Date(Date.now() + 21 * 60_000) }),
            buyers[3]!.client.delete(`/api/v1/holds/${holds[3]!.id}`),
        ]);

        await expectConserved(event._id);
        expect((await holdDoc(holds[0]!.id))?.status).toBe('paid');
        // DELETE and the expiry scan race for the hold with no attempt: either ends it, once
        expect(['released', 'expired']).toContain((await holdDoc(holds[3]!.id))?.status);
    });
});

describe('rule 2 NeverOversold: two buyers, the last ticket', () => {
    it('hold A pays while B waits; remaining never goes below 0 or above the quantity', async () => {
        const event = await insertHoldEvent();
        const a = await holdBuyer();
        const b = await holdBuyer();
        const holdA = await createdHold(a.client, single(event, 'last', 1));
        await createdHold(b.client, single(event, 'last', 1)).catch(() => undefined);
        expect((await tierCounts(event._id)).last?.remaining).toBe(0);

        const started = await startedPayment({ buyer: a, hold: holdA });
        await readPayment(a.client, started.id).expect(200);

        const counts = (await tierCounts(event._id)).last;
        expect(counts).toMatchObject({ quantity: 1, sold: 1, remaining: 0 });
        await expectConserved(event._id);
        // B cannot hold the ticket A bought, even after A's hold is gone
        await createdHold(b.client, single(event, 'last', 1)).catch((err: unknown) => err);
        expect((await tierCounts(event._id)).last).toMatchObject({ sold: 1, remaining: 0 });
    });
});

describe('rule 3 PaidMeansConfirmedOnce', () => {
    it('hold paid <=> exactly one confirmed booking, over competing settles', async () => {
        const c = await checkout(3);
        const started = await startedPayment(c);

        await Promise.all(Array.from({ length: 6 }, () => readPayment(c.buyer.client, started.id)));

        const confirmed = (await bookingDocs()).filter((b) => b.status === 'confirmed');
        expect(confirmed).toHaveLength(1);
        expect((await holdDoc(c.hold.id))?.status).toBe('paid');
    });

    it('an abort inside the settle transaction leaves no paid hold, no booking, no sold stock', async () => {
        const c = await checkout(2);
        const started = await startedPayment(c);
        const spy = vi
            .spyOn(bookingsService, 'convertHold')
            .mockRejectedValueOnce(new Error('boom inside the settle transaction'));

        await readPayment(c.buyer.client, started.id).expect(200);

        expect(spy).toHaveBeenCalledTimes(1);
        expect((await holdDoc(c.hold.id))?.status).toBe('active');
        expect(await bookingDocs()).toHaveLength(0);
        expect((await paymentDoc(started.id))?.status).toBe('processing');
        expect((await tierCounts(c.event._id)).ga).toMatchObject({ sold: 0, remaining: 98 });
        spy.mockRestore();
        // the next read settles it
        expect(paymentOfBody(await readPayment(c.buyer.client, started.id)).status).toBe(
            'succeeded',
        );
    });
});

describe('rule 4 MoneyIsAccounted: a success after the hold ended is refunded, never booked', () => {
    it('release during processing past the lease cap, then a provider success', async () => {
        const c = await checkout(2);
        const started = paymentOfBody(
            await startPay(c.buyer.client, c.hold.id, PENDING).expect(201),
        );
        // The deadline and the 15-minute lease are over: the hold may end now
        await setHold(c.hold.id, { expiresAt: new Date(Date.now() - LEASE_MS - 60_000) });
        await c.buyer.client.delete(`/api/v1/holds/${c.hold.id}`).expect(204);
        expect((await holdDoc(c.hold.id))?.status).toBe('expired');
        const afterEnd = await tierCounts(c.event._id);

        kit.fake.resolve(await providerIdOf(started.id), 'succeeded');
        const settled = paymentOfBody(await readPayment(c.buyer.client, started.id).expect(200));
        await waitForMail();

        expect(settled.status).toBe('succeeded');
        const bookings = await bookingDocs();
        expect(bookings).toHaveLength(1);
        expect(bookings[0]).toMatchObject({
            status: 'failed',
            ref: settled.bookingRef,
            refund: { status: 'pending', reason: 'late_payment', amountCentavos: 300_000 },
        });
        expect(bookings[0]?.qrSecret).toBeUndefined();
        expect(await tierCounts(c.event._id)).toEqual(afterEnd);
        expect((await holdDoc(c.hold.id))?.status).toBe('expired');
        expect(kit.mailbox.messages).toHaveLength(0);
        await expectConserved(c.event._id);
    });
});

describe('rule 4 end state (EBS-65): the late money goes back', () => {
    it('the refund intent of a late success is sent by the refund scan and ends refunded; the booking stays failed', async () => {
        const c = await checkout(2);
        const started = paymentOfBody(
            await startPay(c.buyer.client, c.hold.id, PENDING).expect(201),
        );
        await setHold(c.hold.id, { expiresAt: new Date(Date.now() - LEASE_MS - 60_000) });
        await c.buyer.client.delete(`/api/v1/holds/${c.hold.id}`).expect(204);
        kit.fake.resolve(await providerIdOf(started.id), 'succeeded');
        await readPayment(c.buyer.client, started.id).expect(200);
        const afterEnd = await tierCounts(c.event._id);

        const run = await refundsService.reconcile({ staleAfterMs: 0 });

        expect(run).toMatchObject({ scanned: 1, settled: 1 });
        const [booking] = await bookingDocs();
        expect(booking).toMatchObject({
            status: 'failed',
            refund: { status: 'refunded', reason: 'late_payment', amountCentavos: 300_000 },
        });
        expect(kit.fake.refunds).toHaveLength(1);
        expect(await tierCounts(c.event._id)).toEqual(afterEnd);
        await expectConserved(c.event._id);
    });
});

describe('rule 5 RefundOnlyForTakenMoney', () => {
    it('a provider failure after the hold ended records no refund intent', async () => {
        const c = await checkout(2);
        const started = paymentOfBody(
            await startPay(c.buyer.client, c.hold.id, PENDING).expect(201),
        );
        await setHold(c.hold.id, { expiresAt: new Date(Date.now() - LEASE_MS - 60_000) });
        await holdsService.expireOverdue();
        kit.fake.resolve(await providerIdOf(started.id), 'failed', 'cancelled');

        const settled = paymentOfBody(await readPayment(c.buyer.client, started.id).expect(200));

        expect(settled).toMatchObject({ status: 'failed', failureCode: 'cancelled' });
        expect(await bookingDocs()).toHaveLength(0);
    });
});

describe('rule 6 checkout checks expiresAt', () => {
    it('two parallel starts make a 201 and a 409', async () => {
        const c = await checkout();
        const [a, b] = await Promise.all([
            startPay(c.buyer.client, c.hold.id, CARD),
            startPay(c.buyer.client, c.hold.id, CARD),
        ]);
        expect([a.status, b.status].sort()).toEqual([201, 409]);
        expect(await paymentDocs()).toHaveLength(1);
    });

    it('a start racing the expiry never leaves a processing attempt on an ended hold', async () => {
        for (let round = 0; round < 8; round++) {
            const event = await insertHoldEvent();
            const buyer = await holdBuyer();
            const hold = await createdHold(buyer.client, single(event, 'ga', 1));
            const deadline = new Date(String(hold.expiresAt));
            const justBefore = new Date(deadline.getTime() - 1);
            const justAfter = new Date(deadline.getTime() + 1);

            const [start] = await Promise.allSettled([
                paymentsService.startPayment(
                    buyer.userId,
                    hold.id,
                    { method: 'card', token: 'tok_test_pending_1' },
                    undefined,
                    justBefore,
                ),
                holdsService.expireOverdue({ now: justAfter }),
            ]);

            const status = (await holdDoc(hold.id))?.status;
            const attempts = (await paymentDocs()).filter(
                (p) => String(p.holdId) === hold.id && p.status === 'processing',
            );
            // Either the attempt was refused (and the hold expired), or the lease kept the hold
            if (attempts.length > 0) {
                expect(start.status).toBe('fulfilled');
                expect(status).toBe('active');
            } else {
                expect(status).toBe('expired');
            }
            await expectConserved(event._id);
        }
    });
});

describe('the payment lease (3A)', () => {
    it('the timer and DELETE skip a processing hold until expiresAt + 15 minutes, then end it', async () => {
        const c = await checkout(2);
        await startPay(c.buyer.client, c.hold.id, PENDING).expect(201);
        const deadline = new Date(String(c.hold.expiresAt)).getTime();

        const inside = await holdsService.expireOverdue({ now: new Date(deadline + 5 * 60_000) });
        expect(inside).toMatchObject({ expired: 0, skipped: 1 });
        expect((await holdDoc(c.hold.id))?.status).toBe('active');

        await setHold(c.hold.id, { expiresAt: new Date(Date.now() - LEASE_MS - 1000) });
        const after = await holdsService.expireOverdue();
        expect(after.expired).toBe(1);
        expect((await holdDoc(c.hold.id))?.status).toBe('expired');
        expect((await tierCounts(c.event._id)).ga?.remaining).toBe(100);
    });

    it('a hold with no attempt in flight expires on time', async () => {
        const c = await checkout(2);
        await setHold(c.hold.id, { expiresAt: new Date(Date.now() - 1000) });

        const result = await holdsService.expireOverdue();

        expect(result.expired).toBe(1);
    });
});
