import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { expectConserved, tierCounts } from '../../holds/tests/holds.helpers.js';
import { waitForRefundSends } from '../../refunds/service/index.js';
import { useRefundKit } from '../../refunds/tests/refunds.helpers.js';
import { MIXED_LINES, bookingDocOf, paidOrder, postCancel, refundDocOf } from './cancel.helpers.js';

const kit = useRefundKit();

describe('competing cancels of one booking', () => {
    it('5 parallel cancels: one 200 and four 409 not_cancellable; stock returns once; one refund intent and one provider refund', async () => {
        const order = await paidOrder(MIXED_LINES);
        const eventId = order.event._id as mongoose.Types.ObjectId;

        const results = await Promise.all(
            Array.from({ length: 5 }, () => postCancel(order.buyer.client, order.ref)),
        );
        await waitForRefundSends();

        const statuses = results.map((r) => r.status).sort();
        expect(statuses).toEqual([200, 409, 409, 409, 409]);
        for (const lost of results.filter((r) => r.status === 409)) {
            expect(lost.body).toMatchObject({ code: 'not_cancellable' });
        }
        expect(await tierCounts(eventId)).toMatchObject({
            ga: { quantity: 100, sold: 0, remaining: 100 },
            vip: { quantity: 50, sold: 0, remaining: 50 },
        });
        await expectConserved(eventId);
        expect(await refundDocOf(order.ref)).toMatchObject({
            attempts: 1,
            status: 'refunded',
            amountCentavos: order.totalCentavos,
        });
        expect(kit.fake.calls.filter((c) => c.op === 'refund')).toHaveLength(1);
        expect(kit.fake.refunds).toHaveLength(1);
        expect(await bookingDocOf(order.ref)).toMatchObject({ status: 'cancelled' });
    });

    it('cancels of two different bookings of one event each return their own tickets', async () => {
        const first = await paidOrder([{ tierId: 'ga', qty: 2 }]);
        const eventId = first.event._id as mongoose.Types.ObjectId;
        const second = await paidOrder([{ tierId: 'ga', qty: 3 }], undefined, first.event);
        expect((await tierCounts(eventId)).ga).toMatchObject({ sold: 5, remaining: 95 });

        const [a, b] = await Promise.all([
            postCancel(first.buyer.client, first.ref),
            postCancel(second.buyer.client, second.ref),
        ]);
        await waitForRefundSends();

        expect([a.status, b.status]).toEqual([200, 200]);
        expect((await tierCounts(eventId)).ga).toMatchObject({ sold: 0, remaining: 100 });
        await expectConserved(eventId);
    });
});
