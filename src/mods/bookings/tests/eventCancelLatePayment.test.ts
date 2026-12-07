import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { adminClient } from '../../events/tests/admin.helpers.js';
import { LEASE_MS } from '../../holds/service/index.js';
import { expectConserved, tierCounts } from '../../holds/tests/holds.helpers.js';
import {
    bookingDocs,
    checkout,
    holdDoc,
    paymentDoc,
    paymentOfBody,
    readPayment,
    setHold,
    startPay,
    waitForMail,
} from '../../payments/tests/payments.helpers.js';
import { refundsService, waitForRefundSends } from '../../refunds/service/index.js';
import { useRefundKit } from '../../refunds/tests/refunds.helpers.js';
import { resumeEventCancels } from '../service/index.js';
import { PENDING_CARD, postEventCancel } from './eventCancel.helpers.js';

const kit = useRefundKit();
const providerIdOf = async (id: string): Promise<string> =>
    String((await paymentDoc(id))?.providerPaymentId);

describe('a payment that succeeds after the event was cancelled is refunded, never booked (rule 4)', () => {
    it('the hold stays under the lease, the late success makes a failed booking with a late_payment refund, and a later sweep returns the stock', async () => {
        const c = await checkout(2);
        const started = paymentOfBody(
            await startPay(c.buyer.client, c.hold.id, PENDING_CARD).expect(201),
        );
        const admin = await adminClient();
        await postEventCancel(admin, c.event._id).expect(200);
        expect((await holdDoc(c.hold.id))?.status).toBe('active');

        kit.fake.resolve(await providerIdOf(started.id), 'succeeded');
        const settled = paymentOfBody(await readPayment(c.buyer.client, started.id).expect(200));
        await waitForMail();

        // the money was taken, no ticket was made
        expect(settled).toMatchObject({ status: 'succeeded' });
        const bookings = await bookingDocs();
        expect(bookings).toHaveLength(1);
        expect(bookings[0]).toMatchObject({
            status: 'failed',
            refund: { status: 'pending', reason: 'late_payment', amountCentavos: 300_000 },
        });
        expect(bookings.filter((b) => b.status === 'confirmed')).toHaveLength(0);
        expect((await holdDoc(c.hold.id))?.status).toBe('active');

        // the refund scan sends the late refund; the sweep ends the hold once its attempt is settled
        await refundsService.reconcile({ staleAfterMs: -1_000 });
        const sweep = await resumeEventCancels();
        await waitForRefundSends();

        expect(sweep).toMatchObject({ released: 1 });
        expect((await bookingDocs())[0]).toMatchObject({ refund: { status: 'refunded' } });
        expect(kit.fake.refunds).toHaveLength(1);
        expect((await holdDoc(c.hold.id))?.status).toBe('released');
        expect((await tierCounts(c.event._id as mongoose.Types.ObjectId)).ga).toMatchObject({
            sold: 0,
            remaining: 100,
        });
        await expectConserved(c.event._id as mongoose.Types.ObjectId);
    });

    it('rule 5: a payment the provider failed makes no booking and no refund; the sweep then releases its hold', async () => {
        const c = await checkout(2);
        const started = paymentOfBody(
            await startPay(c.buyer.client, c.hold.id, PENDING_CARD).expect(201),
        );
        const admin = await adminClient();
        await postEventCancel(admin, c.event._id).expect(200);

        kit.fake.resolve(await providerIdOf(started.id), 'failed', 'cancelled');
        const settled = paymentOfBody(await readPayment(c.buyer.client, started.id).expect(200));
        await resumeEventCancels();
        await waitForRefundSends();

        expect(settled).toMatchObject({ status: 'failed' });
        expect(await bookingDocs()).toHaveLength(0);
        expect(kit.fake.refunds).toHaveLength(0);
        expect((await holdDoc(c.hold.id))?.status).toBe('released');
        expect((await tierCounts(c.event._id as mongoose.Types.ObjectId)).ga?.remaining).toBe(100);
    });

    it('past the lease cap the cancel ends the hold; a success that still arrives is refunded as a late payment', async () => {
        const c = await checkout(2);
        const started = paymentOfBody(
            await startPay(c.buyer.client, c.hold.id, PENDING_CARD).expect(201),
        );
        await setHold(c.hold.id, { expiresAt: new Date(Date.now() - LEASE_MS - 60_000) });
        const admin = await adminClient();

        await postEventCancel(admin, c.event._id).expect(200);

        expect((await holdDoc(c.hold.id))?.status).toBe('released');
        kit.fake.resolve(await providerIdOf(started.id), 'succeeded');
        await readPayment(c.buyer.client, started.id).expect(200);
        await refundsService.reconcile({ staleAfterMs: -1_000 });

        const [booking] = await bookingDocs();
        expect(booking).toMatchObject({ status: 'failed', refund: { reason: 'late_payment' } });
        expect(kit.fake.refunds).toHaveLength(1);
        expect((await tierCounts(c.event._id as mongoose.Types.ObjectId)).ga).toMatchObject({
            sold: 0,
            remaining: 100,
        });
    });

    it('the provider success racing the cancel: either a cancelled booking with an event refund, or a late refund; never a confirmed one, one refund, stock whole', async () => {
        const admin = await adminClient();
        for (let round = 0; round < 4; round += 1) {
            const c = await checkout(2);
            const started = paymentOfBody(
                await startPay(c.buyer.client, c.hold.id, PENDING_CARD).expect(201),
            );
            kit.fake.resolve(await providerIdOf(started.id), 'succeeded');

            const [read, cancel] = await Promise.all([
                readPayment(c.buyer.client, started.id),
                postEventCancel(admin, c.event._id),
            ]);
            expect(read.status).toBe(200);
            expect(cancel.status).toBe(200);
            await waitForMail();
            await refundsService.reconcile({ staleAfterMs: -1_000 });
            await resumeEventCancels();
            await waitForRefundSends();

            const eventBookings = (await bookingDocs()).filter(
                (b) => String((b.event as { id: unknown }).id) === String(c.event._id),
            );
            expect(eventBookings).toHaveLength(1);
            const [booking] = eventBookings;
            expect(booking?.status).not.toBe('confirmed');
            const refund = booking?.refund as { reason: string; status: string; attempts: number };
            expect(['event_cancelled', 'late_payment']).toContain(refund.reason);
            expect(refund).toMatchObject({ status: 'refunded', attempts: 1 });
            expect(booking?.status).toBe(
                refund.reason === 'event_cancelled' ? 'cancelled' : 'failed',
            );
            expect((await tierCounts(c.event._id as mongoose.Types.ObjectId)).ga).toMatchObject({
                sold: 0,
                remaining: 100,
            });
            await expectConserved(c.event._id as mongoose.Types.ObjectId);
            // clean slate for the next round's counts
            kit.fake.refunds.length = 0;
            await mongoose.connection.collection('bookings').deleteMany({});
        }
    });
});
