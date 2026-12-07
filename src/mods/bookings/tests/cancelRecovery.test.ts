import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { withTransaction } from '../../../core/db/withTransaction.js';
import { tierCounts } from '../../holds/tests/holds.helpers.js';
import { refundsService, waitForRefundSends } from '../../refunds/service/index.js';
import { useRefundKit } from '../../refunds/tests/refunds.helpers.js';
import { bookingsService } from '../service/index.js';
import {
    bookingDocOf,
    paidOrder,
    postCancel,
    refundDocOf,
    type CancelBody,
} from './cancel.helpers.js';

const kit = useRefundKit();

describe('a cancel while the provider is down, and after a restart', () => {
    it('answers 200 with the refund pending when the provider is unavailable; the intent is kept', async () => {
        const order = await paidOrder();
        kit.fake.failNextCalls('refund', 5);

        const res = await postCancel(order.buyer.client, order.ref).expect(200);
        await waitForRefundSends();

        expect((res.body as CancelBody).booking).toMatchObject({
            status: 'cancelled',
            refund: { status: 'pending', attempts: 1 },
        });
        expect(await bookingDocOf(order.ref)).toMatchObject({ status: 'cancelled' });
        expect(await refundDocOf(order.ref)).toMatchObject({
            status: 'pending',
            attempts: 1,
            amountCentavos: order.totalCentavos,
        });
        expect(kit.fake.refunds).toHaveLength(0);
    });

    it('the refund timer step sends the kept intent once the provider is back', async () => {
        const order = await paidOrder();
        kit.fake.failNextCalls('refund', 1);
        await postCancel(order.buyer.client, order.ref).expect(200);
        await waitForRefundSends();
        expect(await refundDocOf(order.ref)).toMatchObject({ status: 'pending' });

        const run = await refundsService.reconcile({ staleAfterMs: -1_000 });

        expect(run).toMatchObject({ scanned: 1, settled: 1 });
        expect(await refundDocOf(order.ref)).toMatchObject({ status: 'refunded', attempts: 1 });
        expect(kit.fake.refunds).toHaveLength(1);
        expect(kit.fake.refunds[0]?.amountCentavos).toBe(order.totalCentavos);
    });

    it('a restart between the commit and the send loses nothing: reconcile sends the intent', async () => {
        const order = await paidOrder();
        // The process stops right after the commit: the transaction ran, no send was started
        await withTransaction((session) =>
            bookingsService.cancelBookingTx(
                order.ref,
                { userId: order.buyer.userId, reason: 'buyer_cancel' },
                session,
            ),
        );
        expect(await refundDocOf(order.ref)).toMatchObject({ status: 'pending', attempts: 1 });
        expect(kit.fake.refunds).toHaveLength(0);

        const run = await refundsService.reconcile({ staleAfterMs: -1_000 });

        expect(run).toMatchObject({ scanned: 1, settled: 1 });
        expect(await refundDocOf(order.ref)).toMatchObject({ status: 'refunded', attempts: 1 });
        expect(kit.fake.refunds).toHaveLength(1);
    });

    it('a provider call that throws never rolls back the cancel', async () => {
        const order = await paidOrder();
        kit.fake.failNextCalls('refund', 1, new Error('provider exploded'));

        await postCancel(order.buyer.client, order.ref).expect(200);
        await waitForRefundSends();

        expect(await bookingDocOf(order.ref)).toMatchObject({ status: 'cancelled' });
        expect((await tierCounts(order.event._id as mongoose.Types.ObjectId)).ga).toMatchObject({
            sold: 0,
            remaining: 100,
        });
        expect(await refundDocOf(order.ref)).toMatchObject({ status: 'pending' });
    });

    it('aborts the whole cancel when the stock cannot be returned: 500, still confirmed, no refund intent, stock unchanged', async () => {
        const order = await paidOrder([
            { tierId: 'ga', qty: 2 },
            { tierId: 'vip', qty: 1 },
        ]);
        // The VIP tier was removed from the event after the sale
        await mongoose.connection.collection('events').updateOne({ _id: order.event._id }, [
            {
                $set: {
                    tiers: {
                        $filter: { input: '$tiers', cond: { $ne: ['$$this.id', 'vip'] } },
                    },
                },
            },
        ]);
        const before = await tierCounts(order.event._id as mongoose.Types.ObjectId);

        const res = await postCancel(order.buyer.client, order.ref).expect(500);
        await waitForRefundSends();

        expect(JSON.stringify(res.body)).not.toMatch(/Stock|stack|mongo/i);
        const stored = await bookingDocOf(order.ref);
        expect(stored).toMatchObject({ status: 'confirmed' });
        expect(stored?.cancelledAt).toBeUndefined();
        expect(stored?.refund).toBeUndefined();
        expect(await tierCounts(order.event._id as mongoose.Types.ObjectId)).toEqual(before);
        expect(kit.fake.refunds).toHaveLength(0);
    });
});
