import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { withTransaction } from '../../../core/db/withTransaction.js';
import { expectConserved, tierCounts } from '../../holds/tests/holds.helpers.js';
import { refundsService, waitForRefundSends } from '../../refunds/service/index.js';
import { useRefundKit } from '../../refunds/tests/refunds.helpers.js';
import { BookingCancelConflictError, bookingsService } from '../service/index.js';
import { bookingDocOf, paidOrder, postCancel, refundDocOf } from './cancel.helpers.js';

const kit = useRefundKit();

// Stands in for the event cancel of EBS-67: it calls the shared transition in its own transaction
// and sends the refund after the commit, as that ticket will.
async function cancelByEvent(ref: string): Promise<'won' | 'lost'> {
    try {
        const { refundCreated } = await withTransaction((session) =>
            bookingsService.cancelBookingTx(ref, { reason: 'event_cancelled' }, session),
        );
        if (refundCreated) refundsService.trackSend(ref);
        return 'won';
    } catch (err) {
        if (err instanceof BookingCancelConflictError) return 'lost';
        throw err;
    }
}

describe('buyer cancel racing an event cancel of the same booking', () => {
    it('exactly one wins: one refund intent, one stock return, one provider refund', async () => {
        for (let round = 0; round < 3; round += 1) {
            const order = await paidOrder([{ tierId: 'ga', qty: 2 }]);
            const eventId = order.event._id as mongoose.Types.ObjectId;

            const [buyer, event] = await Promise.all([
                postCancel(order.buyer.client, order.ref),
                cancelByEvent(order.ref),
            ]);
            await waitForRefundSends();

            const buyerWon = buyer.status === 200;
            expect([buyerWon, event === 'won'].filter(Boolean)).toHaveLength(1);
            expect(buyerWon ? 200 : 409).toBe(buyer.status);
            expect(await refundDocOf(order.ref)).toMatchObject({
                attempts: 1,
                status: 'refunded',
                reason: buyerWon ? 'buyer_cancel' : 'event_cancelled',
            });
            expect((await tierCounts(eventId)).ga).toMatchObject({ sold: 0, remaining: 100 });
            await expectConserved(eventId);
        }
        expect(kit.fake.refunds).toHaveLength(3);
    });

    it('a booking the event cancel already cancelled answers the buyer 409 not_cancellable, on an event that is cancelled', async () => {
        const order = await paidOrder();
        await mongoose.connection
            .collection('events')
            .updateOne({ _id: order.event._id }, { $set: { status: 'cancelled' } });
        expect(await cancelByEvent(order.ref)).toBe('won');
        await waitForRefundSends();

        const res = await postCancel(order.buyer.client, order.ref).expect(409);
        await waitForRefundSends();

        expect(res.body).toMatchObject({ code: 'not_cancellable' });
        expect(await refundDocOf(order.ref)).toMatchObject({
            reason: 'event_cancelled',
            attempts: 1,
        });
        expect((await tierCounts(order.event._id as mongoose.Types.ObjectId)).ga).toMatchObject({
            sold: 0,
            remaining: 100,
        });
        expect(kit.fake.refunds).toHaveLength(1);
    });

    it('the event cancel does not touch a booking the buyer cancelled first', async () => {
        const order = await paidOrder();
        await postCancel(order.buyer.client, order.ref).expect(200);
        await waitForRefundSends();
        const before = await bookingDocOf(order.ref);

        expect(await cancelByEvent(order.ref)).toBe('lost');

        expect(await bookingDocOf(order.ref)).toEqual(before);
        expect(kit.fake.refunds).toHaveLength(1);
    });
});
