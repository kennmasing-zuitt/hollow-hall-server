import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { adminClient } from '../../events/tests/admin.helpers.js';
import { holdsService } from '../../holds/service/index.js';
import { expectConserved, tierCounts } from '../../holds/tests/holds.helpers.js';
import {
    createdHold,
    holdBuyer,
    insertHoldEvent,
    postHold,
    single,
} from '../../holds/tests/holdRoutes.helpers.js';
import { resumeEventCancels } from '../service/index.js';
import { waitForRefundSends } from '../../refunds/service/index.js';
import { useRefundKit } from '../../refunds/tests/refunds.helpers.js';
import { paidOrder, postCancel } from './cancel.helpers.js';
import { bookingDocsOf, holdDocsOf, postEventCancel } from './eventCancel.helpers.js';

const kit = useRefundKit();

describe('statechart rules 1-3 with the event cancel racing others', () => {
    it('event cancel || customer cancel || DELETE hold || expiry: stock never leaves 0..quantity and ends whole', async () => {
        const admin = await adminClient();
        for (let round = 0; round < 3; round += 1) {
            const event = await insertHoldEvent({ pick: true });
            const eventId = event._id as mongoose.Types.ObjectId;
            const one = await paidOrder([{ tierId: 'ga', qty: 2 }], await holdBuyer(), event);
            await paidOrder([{ tierId: 'ga', qty: 3 }], await holdBuyer(), event);
            const holder = await holdBuyer();
            const toDelete = await createdHold(holder.client, single(event, 'vip', 2));
            const toExpire = await createdHold((await holdBuyer()).client, single(event, 'vip', 1));
            await mongoose.connection
                .collection('holds')
                .updateOne(
                    { _id: new mongoose.Types.ObjectId(toExpire.id) },
                    { $set: { expiresAt: new Date(Date.now() - 1000) } },
                );

            const [cancel, mine, , , expiry] = await Promise.all([
                postEventCancel(admin, event._id),
                postCancel(one.buyer.client, one.ref),
                holder.client.delete(`/api/v1/holds/${toDelete.id}`),
                // a second event cancel at the same time: one of the two wins
                postEventCancel(admin, event._id),
                holdsService.expireOverdue(),
            ]);
            await waitForRefundSends();
            await resumeEventCancels();
            await waitForRefundSends();

            expect(cancel.status === 200 || cancel.status === 409).toBe(true);
            expect([200, 409]).toContain(mine.status);
            expect(expiry.failed).toBe(0);
            const counts = (await tierCounts(eventId)).ga!;
            expect(counts.remaining).toBeGreaterThanOrEqual(0);
            expect(counts.remaining).toBeLessThanOrEqual(counts.quantity);
            // rule 1: everything is back
            expect(await tierCounts(eventId)).toMatchObject({
                ga: { sold: 0, remaining: 100 },
                vip: { sold: 0, remaining: 50 },
            });
            await expectConserved(eventId);
            // rule 3: each paid hold has exactly one booking, now cancelled, with exactly one refund
            const paidHolds = (await holdDocsOf(eventId)).filter((h) => h.status === 'paid');
            expect(paidHolds).toHaveLength(2);
            const bookings = await bookingDocsOf(eventId);
            expect(bookings).toHaveLength(2);
            expect(bookings.map((b) => String(b.holdId)).sort()).toEqual(
                paidHolds.map((h) => String(h._id)).sort(),
            );
            for (const booking of bookings) {
                expect(booking.status).toBe('cancelled');
                expect(booking.refund).toMatchObject({ status: 'refunded', attempts: 1 });
            }
            expect(kit.fake.refunds).toHaveLength(2 * (round + 1));
        }
    });
});

describe('rule 6: no hold can be made once the cancel has committed', () => {
    it('hold creation racing the event cancel: no active hold is left, and the stock is whole', async () => {
        const admin = await adminClient();
        for (let round = 0; round < 3; round += 1) {
            const event = await insertHoldEvent();
            const eventId = event._id as mongoose.Types.ObjectId;
            const buyers = await Promise.all([holdBuyer(), holdBuyer(), holdBuyer(), holdBuyer()]);

            const results = await Promise.all([
                ...buyers.map((b) => postHold(b.client, single(event, 'ga', 2))),
                postEventCancel(admin, event._id),
            ]);
            await resumeEventCancels();

            expect(results[results.length - 1]?.status).toBe(200);
            for (const res of results.slice(0, -1))
                expect([201, 404, 409, 410, 422]).toContain(res.status);
            expect((await holdDocsOf(eventId)).filter((h) => h.status === 'active')).toHaveLength(
                0,
            );
            expect((await tierCounts(eventId)).ga).toMatchObject({ sold: 0, remaining: 100 });
            await expectConserved(eventId);
            // and a hold made now is refused
            const late = await postHold(buyers[0]!.client, single(event, 'ga', 1));
            expect(late.status).toBeGreaterThanOrEqual(400);
            expect(late.status).toBeLessThan(500);
        }
    });
});
