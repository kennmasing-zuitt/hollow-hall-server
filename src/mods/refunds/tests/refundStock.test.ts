import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { refundsService, waitForRefundSends } from '../service/index.js';
import { adminClient, postRetry, refundCase, useRefundKit } from './refunds.helpers.js';

const kit = useRefundKit();

const snapshot = async (c: {
    event: { _id: mongoose.Types.ObjectId };
    hold: { _id: mongoose.Types.ObjectId };
}): Promise<unknown> => ({
    event: await mongoose.connection.collection('events').findOne({ _id: c.event._id }),
    hold: await mongoose.connection.collection('holds').findOne({ _id: c.hold._id }),
});

describe('statechart rules 1, 2 and 3: a refund never moves stock, holds or the booking status', () => {
    it('start, send, fail, retry and settle leave the event, the hold and the booking status alone', async () => {
        const c = await refundCase(kit, { attempts: 1 });
        const before = await snapshot(c);
        const admin = await adminClient();
        kit.fake.failNextRefund();

        await refundsService.advance(c.ref);
        expect(await snapshot(c)).toEqual(before);
        await postRetry(admin, c.ref).expect(200);
        await waitForRefundSends();

        expect(await snapshot(c)).toEqual(before);
        const booking = await mongoose.connection.collection('bookings').findOne({ ref: c.ref });
        expect(booking).toMatchObject({ status: 'cancelled', refund: { status: 'refunded' } });
    });

    it('startRefund on a paid booking leaves stock and the hold alone', async () => {
        const c = await refundCase(kit);
        await mongoose.connection
            .collection('bookings')
            .updateOne({ ref: c.ref }, { $unset: { refund: '' } });
        const before = await snapshot(c);

        await refundsService.startRefund({ bookingRef: c.ref, reason: 'buyer_cancel' });

        expect(await snapshot(c)).toEqual(before);
    });
});
