import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { expectConserved, tierCounts } from '../../holds/tests/holds.helpers.js';
import { useRefundKit } from '../../refunds/tests/refunds.helpers.js';
import { waitForRefundSends } from '../../refunds/service/index.js';
import {
    MIXED_LINES,
    bookingDocOf,
    frozenOf,
    paidOrder,
    postCancel,
    refundDocOf,
    type CancelBody,
} from './cancel.helpers.js';

const kit = useRefundKit();

describe('POST /bookings/:id/cancel', () => {
    it('cancels the whole booking and answers with the owner view: cancelled, refund pending for the full amount, no QR', async () => {
        const order = await paidOrder();

        const res = await postCancel(order.buyer.client, order.ref).expect(200);
        const { booking } = res.body as CancelBody;

        expect(Object.keys(res.body)).toEqual(['booking']);
        expect(booking).toMatchObject({
            ref: order.ref,
            status: 'cancelled',
            cancellable: false,
            total: order.totalCentavos / 100,
            refund: {
                status: 'pending',
                amount: order.totalCentavos / 100,
                reason: 'buyer_cancel',
                attempts: 1,
            },
        });
        expect(typeof booking.cancelledAt).toBe('string');
        expect(booking.qrCode).toBeUndefined();
        expect(JSON.stringify(res.body)).not.toContain('HHB1:');
        expect(res.headers['cache-control']).toBe('no-store');
        await waitForRefundSends();
    });

    it('sends the refund to the provider after the commit, for the paid amount, once', async () => {
        const order = await paidOrder();

        await postCancel(order.buyer.client, order.ref).expect(200);
        await waitForRefundSends();

        expect(kit.fake.refunds).toHaveLength(1);
        expect(kit.fake.refunds[0]?.amountCentavos).toBe(order.totalCentavos);
        expect(await refundDocOf(order.ref)).toMatchObject({ status: 'refunded', attempts: 1 });
    });

    it('returns the sold tickets of every tier of a mixed order and keeps stock conserved (rules 1 and 2)', async () => {
        const order = await paidOrder(MIXED_LINES);
        expect(await tierCounts(order.event._id as mongoose.Types.ObjectId)).toMatchObject({
            ga: { sold: 2, remaining: 98 },
            vip: { sold: 1, remaining: 49 },
        });
        await expectConserved(order.event._id as mongoose.Types.ObjectId);

        await postCancel(order.buyer.client, order.ref).expect(200);
        await waitForRefundSends();

        expect(await tierCounts(order.event._id as mongoose.Types.ObjectId)).toMatchObject({
            ga: { quantity: 100, sold: 0, remaining: 100 },
            vip: { quantity: 50, sold: 0, remaining: 50 },
            last: { quantity: 1, sold: 0, remaining: 1 },
        });
        await expectConserved(order.event._id as mongoose.Types.ObjectId);
    });

    it('keeps the hold paid and every snapshot field of the booking (rule 3)', async () => {
        const order = await paidOrder(MIXED_LINES);
        const before = await frozenOf(order.ref);

        await postCancel(order.buyer.client, order.ref).expect(200);
        await waitForRefundSends();

        expect(await frozenOf(order.ref)).toEqual(before);
        const stored = await bookingDocOf(order.ref);
        expect(stored).toMatchObject({ status: 'cancelled', cancelledAt: expect.any(Date) });
        const hold = await mongoose.connection
            .collection('holds')
            .findOne({ _id: new mongoose.Types.ObjectId(order.holdId) });
        expect(hold?.status).toBe('paid');
        expect(await mongoose.connection.collection('bookings').countDocuments()).toBe(1);
    });

    it('ignores a body that names an amount, lines or a refund: the refund is the paid amount and the whole order', async () => {
        const order = await paidOrder(MIXED_LINES);

        const res = await postCancel(order.buyer.client, order.ref, {
            amount: 1,
            lines: [{ tierId: 'ga', qty: 1 }],
            items: [],
            refund: { status: 'refunded', amountCentavos: 1 },
            status: 'confirmed',
        }).expect(200);
        await waitForRefundSends();

        const { booking } = res.body as CancelBody;
        expect(booking.refund?.amount).toBe(order.totalCentavos / 100);
        expect(await refundDocOf(order.ref)).toMatchObject({
            amountCentavos: order.totalCentavos,
        });
        expect(await tierCounts(order.event._id as mongoose.Types.ObjectId)).toMatchObject({
            ga: { sold: 0, remaining: 100 },
            vip: { sold: 0, remaining: 50 },
        });
        expect(kit.fake.refunds.map((r) => r.amountCentavos)).toEqual([order.totalCentavos]);
    });

    it('shows the cancelled booking on a later read, still without a QR code', async () => {
        const order = await paidOrder();
        await postCancel(order.buyer.client, order.ref).expect(200);
        await waitForRefundSends();

        const read = await order.buyer.client.get(`/api/v1/bookings/${order.ref}`).expect(200);

        const { booking } = read.body as CancelBody;
        expect(booking).toMatchObject({ status: 'cancelled', refund: { status: 'refunded' } });
        expect(booking.qrCode).toBeUndefined();
    });
});
