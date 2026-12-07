import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { withTransaction } from '../../../core/db/withTransaction.js';
import { eventsService } from '../../events/service/index.js';
import { expectConserved, tierCounts } from '../../holds/tests/holds.helpers.js';
import { createdHold, holdBuyer, single } from '../../holds/tests/holdRoutes.helpers.js';
import { waitForRefundSends } from '../../refunds/service/index.js';
import { useRefundKit } from '../../refunds/tests/refunds.helpers.js';
import { bookingsService } from '../service/index.js';
import { bookingDocsOf, holdDocsOf, paidOrdersOnOneEvent } from './eventCancel.helpers.js';

const kit = useRefundKit();

// Only the first step of the cancel: the event is flipped and nothing else is done yet
const flipOnly = (eventId: unknown): Promise<void> =>
    withTransaction((session) => eventsService.admin.markEventCancelled(String(eventId), session));

const confirmedOf = async (eventId: unknown): Promise<number> =>
    (await bookingDocsOf(eventId)).filter((b) => b.status === 'confirmed').length;

describe('bounded, resumable batches (AC4)', () => {
    it('batchSize 2 / maxBatches 1: more is true until the last run, and each run does at most 2 bookings', async () => {
        const orders = await paidOrdersOnOneEvent(5);
        const eventId = orders[0]!.event._id;
        await flipOnly(eventId);
        const bounds = { batchSize: 2, maxBatches: 1 };

        const first = await bookingsService.drainEventCancel(eventId, bounds);
        expect(first).toMatchObject({ cancelled: 2, more: true });
        expect(await confirmedOf(eventId)).toBe(3);

        const second = await bookingsService.drainEventCancel(eventId, bounds);
        expect(second).toMatchObject({ cancelled: 2, more: true });

        const third = await bookingsService.drainEventCancel(eventId, bounds);
        expect(third).toMatchObject({ cancelled: 1, more: false });
        await waitForRefundSends();

        expect(await confirmedOf(eventId)).toBe(0);
        expect(kit.fake.refunds).toHaveLength(5);
        expect((await tierCounts(eventId as mongoose.Types.ObjectId)).ga).toMatchObject({
            sold: 0,
            remaining: 100,
        });
        const again = await bookingsService.drainEventCancel(eventId, bounds);
        expect(again).toMatchObject({ released: 0, cancelled: 0, failed: 0, more: false });
    });

    it('releases active holds in bounded pages too', async () => {
        const orders = await paidOrdersOnOneEvent(1);
        const event = orders[0]!.event;
        for (let i = 0; i < 3; i += 1) {
            await createdHold((await holdBuyer()).client, single(event, 'vip', 1));
        }
        await flipOnly(event._id);

        const first = await bookingsService.drainEventCancel(event._id, {
            batchSize: 2,
            maxBatches: 1,
        });
        expect(first).toMatchObject({ released: 2, more: true });
        const second = await bookingsService.drainEventCancel(event._id, {
            batchSize: 2,
            maxBatches: 1,
        });
        expect(second).toMatchObject({ released: 1 });

        const holds = await holdDocsOf(event._id);
        expect(holds.filter((h) => h.status === 'active')).toHaveLength(0);
        await expectConserved(event._id as mongoose.Types.ObjectId);
    });

    it('run twice, and three at once: each booking gets one refund, one key, and its stock back once', async () => {
        const orders = await paidOrdersOnOneEvent(4);
        const eventId = orders[0]!.event._id;
        await flipOnly(eventId);

        const runs = await Promise.all([
            bookingsService.drainEventCancel(eventId),
            bookingsService.drainEventCancel(eventId),
            bookingsService.drainEventCancel(eventId),
        ]);
        await bookingsService.drainEventCancel(eventId);
        await waitForRefundSends();

        // every booking was cancelled by exactly one of the runs
        expect(runs.reduce((n, run) => n + run.cancelled, 0)).toBe(4);
        const bookings = await bookingDocsOf(eventId);
        expect(bookings.every((b) => b.status === 'cancelled')).toBe(true);
        const keys = bookings.map((b) => (b.refund as { idempotencyKey: string }).idempotencyKey);
        expect(new Set(keys).size).toBe(4);
        expect(bookings.every((b) => (b.refund as { attempts: number }).attempts === 1)).toBe(true);
        expect(kit.fake.refunds).toHaveLength(4);
        expect((await tierCounts(eventId as mongoose.Types.ObjectId)).ga).toMatchObject({
            sold: 0,
            remaining: 100,
        });
        await expectConserved(eventId as mongoose.Types.ObjectId);
    });
});
