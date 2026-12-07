import { describe, expect, it } from 'vitest';
import { holdsService, LEASE_MS } from '../../holds/service/index.js';
import { tierCounts } from '../../holds/tests/holds.helpers.js';
import { paymentsService } from '../service/index.js';
import {
    CARD,
    NOW_ALL,
    bookingDocs,
    checkout,
    holdDoc,
    paymentDoc,
    paymentOfBody,
    setHold,
    startPay,
    startedPayment,
    usePaymentKit,
    waitForMail,
} from './payments.helpers.js';
import mongoose from 'mongoose';

const kit = usePaymentKit();
const PENDING = { method: 'card', token: 'tok_test_pending_1' };

describe('reconcilePayments: the server settles what the client no longer polls', () => {
    it('settles a processing attempt from the provider and confirms the booking', async () => {
        const c = await checkout(2);
        const started = await startedPayment(c);

        const result = await paymentsService.reconcilePayments(NOW_ALL);
        await waitForMail();

        expect(result).toMatchObject({ scanned: 1, settled: 1, failed: 0 });
        expect((await paymentDoc(started.id))?.status).toBe('succeeded');
        expect(await bookingDocs()).toHaveLength(1);
        expect(kit.mailbox.messages).toHaveLength(1);
    });

    it('leaves an attempt nobody touched recently alone until it is stale', async () => {
        const c = await checkout();
        const started = await startedPayment(c);

        const result = await paymentsService.reconcilePayments({ staleAfterMs: 60_000 });

        expect(result.scanned).toBe(0);
        expect((await paymentDoc(started.id))?.status).toBe('processing');
    });

    it('keeps a payment the provider still holds as processing', async () => {
        const c = await checkout();
        const started = paymentOfBody(
            await startPay(c.buyer.client, c.hold.id, PENDING).expect(201),
        );

        const result = await paymentsService.reconcilePayments(NOW_ALL);

        expect(result).toMatchObject({ scanned: 1, settled: 0, waiting: 1 });
        expect((await paymentDoc(started.id))?.status).toBe('processing');
        expect(kit.fake.calls.some((call) => call.op === 'cancel')).toBe(false);
    });

    it('a timeout from the provider on the first read is settled by the next run', async () => {
        const c = await checkout();
        const started = await startedPayment(c);
        kit.fake.failNextCalls('retrieve');

        const first = await paymentsService.reconcilePayments(NOW_ALL);
        const second = await paymentsService.reconcilePayments(NOW_ALL);

        expect(first).toMatchObject({ failed: 1, settled: 0 });
        expect(second).toMatchObject({ failed: 0, settled: 1 });
        expect((await paymentDoc(started.id))?.status).toBe('succeeded');
    });

    it('one attempt that cannot be read does not stop the others', async () => {
        const a = await checkout();
        const b = await checkout();
        const first = await startedPayment(a);
        const second = await startedPayment(b);
        kit.fake.failNextCalls('retrieve');

        const result = await paymentsService.reconcilePayments(NOW_ALL);

        expect(result).toMatchObject({ scanned: 2, failed: 1, settled: 1 });
        const statuses = [
            (await paymentDoc(first.id))?.status,
            (await paymentDoc(second.id))?.status,
        ].sort();
        expect(statuses).toEqual(['processing', 'succeeded']);
    });
});

describe('reconcilePayments: an attempt with no provider id', () => {
    it('after the grace time, one that never reached the provider fails (not_started), nothing booked', async () => {
        const c = await checkout();
        kit.fake.failNextCalls('createPayment');
        const started = paymentOfBody(
            await startPay(c.buyer.client, c.hold.id, PENDING).expect(201),
        );

        const early = await paymentsService.reconcilePayments({
            staleAfterMs: 0,
            noRefGraceMs: 60_000,
        });
        expect(early).toMatchObject({ settled: 0, waiting: 1 });
        expect((await paymentDoc(started.id))?.status).toBe('processing');

        const late = await paymentsService.reconcilePayments(NOW_ALL);
        expect(late.settled).toBe(1);
        expect(await paymentDoc(started.id)).toMatchObject({
            status: 'failed',
            failureCode: 'not_started',
        });
        expect(await bookingDocs()).toHaveLength(0);
    });

    it('one the provider did create is found by our idempotency key and settled', async () => {
        const c = await checkout(2);
        const started = await startedPayment(c);
        // The id was never saved (a crash after the provider call)
        await mongoose.connection
            .collection('payments')
            .updateOne(
                { _id: new mongoose.Types.ObjectId(started.id) },
                { $unset: { providerPaymentId: '' } },
            );

        const result = await paymentsService.reconcilePayments(NOW_ALL);

        expect(result.settled).toBe(1);
        expect(await paymentDoc(started.id)).toMatchObject({ status: 'succeeded' });
        expect(typeof (await paymentDoc(started.id))?.providerPaymentId).toBe('string');
        expect(await bookingDocs()).toHaveLength(1);
    });
});

describe('reconcilePayments: the answer to the last provider call is lost (EBS-63 review F1)', () => {
    // PayMongo cannot search by our key; the attach times out after the card may be charged
    it('the id saved before the charge lets reconcile settle it: a booking, never failed/not_started', async () => {
        const c = await checkout(2);
        kit.fake.searchable = false;
        kit.fake.failNextCalls('attach');

        const started = paymentOfBody(await startPay(c.buyer.client, c.hold.id, CARD).expect(201));
        expect(started.status).toBe('processing');
        expect(typeof (await paymentDoc(started.id))?.providerPaymentId).toBe('string');

        const result = await paymentsService.reconcilePayments(NOW_ALL);
        await waitForMail();

        expect(result.settled).toBe(1);
        expect(await paymentDoc(started.id)).toMatchObject({ status: 'succeeded' });
        expect(await bookingDocs()).toHaveLength(1);
        expect((await holdDoc(c.hold.id))?.status).toBe('paid');
    });

    it('when the hold ended before the lost answer was read, it is a late payment with a refund intent', async () => {
        const c = await checkout(2);
        kit.fake.searchable = false;
        kit.fake.failNextCalls('attach');
        const started = paymentOfBody(await startPay(c.buyer.client, c.hold.id, CARD).expect(201));
        await setHold(c.hold.id, { expiresAt: new Date(Date.now() - LEASE_MS - 60_000) });
        await holdsService.expireOverdue();
        expect((await holdDoc(c.hold.id))?.status).toBe('expired');

        await paymentsService.reconcilePayments(NOW_ALL);

        expect((await paymentDoc(started.id))?.failureCode).not.toBe('not_started');
        const bookings = await bookingDocs();
        expect(bookings).toHaveLength(1);
        expect(bookings[0]).toMatchObject({
            status: 'failed',
            refund: { status: 'pending', reason: 'late_payment' },
        });
    });
});

describe('reconcilePayments: a provider payment that was never attached', () => {
    it('is left alone inside the grace time, then cancelled; the attempt fails and nothing is booked', async () => {
        const c = await checkout();
        kit.fake.unattached = true;
        const started = paymentOfBody(
            await startPay(c.buyer.client, c.hold.id, PENDING).expect(201),
        );

        const early = await paymentsService.reconcilePayments({
            staleAfterMs: 0,
            noRefGraceMs: 60_000,
        });
        expect(early.waiting).toBe(1);
        expect(kit.fake.calls.some((call) => call.op === 'cancel')).toBe(false);

        const late = await paymentsService.reconcilePayments(NOW_ALL);
        expect(late.settled).toBe(1);
        expect(await paymentDoc(started.id)).toMatchObject({
            status: 'failed',
            failureCode: 'cancelled',
        });
        expect(await bookingDocs()).toHaveLength(0);
    });
});

describe('reconcilePayments: the lease runs out (3A)', () => {
    it('within 15 minutes of the deadline the provider is only asked, never told to cancel', async () => {
        const c = await checkout();
        await startPay(c.buyer.client, c.hold.id, PENDING).expect(201);
        await setHold(c.hold.id, { expiresAt: new Date(Date.now() - 5 * 60_000) });

        const result = await paymentsService.reconcilePayments(NOW_ALL);

        expect(result.waiting).toBe(1);
        expect(kit.fake.calls.some((call) => call.op === 'cancel')).toBe(false);
    });

    it('after 15 minutes the provider is asked to cancel; the attempt ends failed and the hold may expire', async () => {
        const c = await checkout(2);
        const started = paymentOfBody(
            await startPay(c.buyer.client, c.hold.id, PENDING).expect(201),
        );
        await setHold(c.hold.id, { expiresAt: new Date(Date.now() - LEASE_MS - 60_000) });

        const result = await paymentsService.reconcilePayments(NOW_ALL);

        expect(result.settled).toBe(1);
        expect(await paymentDoc(started.id)).toMatchObject({
            status: 'failed',
            failureCode: 'cancelled',
        });
        expect(kit.fake.calls.some((call) => call.op === 'cancel')).toBe(true);
        expect((await holdsService.expireOverdue()).expired).toBe(1);
        expect((await holdDoc(c.hold.id))?.status).toBe('expired');
        expect((await tierCounts(c.event._id)).ga?.remaining).toBe(100);
        expect(await bookingDocs()).toHaveLength(0);
    });

    it('a success that wins against the cancel after the hold ended is a late payment, never a booking', async () => {
        const c = await checkout(2);
        const started = paymentOfBody(
            await startPay(c.buyer.client, c.hold.id, PENDING).expect(201),
        );
        await setHold(c.hold.id, { expiresAt: new Date(Date.now() - LEASE_MS - 60_000) });
        await holdsService.expireOverdue();
        kit.fake.resolve(String((await paymentDoc(started.id))?.providerPaymentId), 'succeeded');

        await paymentsService.reconcilePayments(NOW_ALL);

        const bookings = await bookingDocs();
        expect(bookings).toHaveLength(1);
        expect(bookings[0]).toMatchObject({
            status: 'failed',
            refund: { status: 'pending', reason: 'late_payment' },
        });
    });
});
