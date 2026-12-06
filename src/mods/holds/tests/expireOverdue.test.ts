import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildHold } from '../../../tests/fixtures/index.js';
import { eventsService } from '../../events/service/index.js';
import { holdsService } from '../service/index.js';
import { QUANTITY, expectConserved, gaLine, holdOf, insertEventWithHeld } from './holds.helpers.js';
import {
    NOW,
    countByStatus,
    insertOverdueHolds,
    minutesFrom,
    remainingGa,
} from './expiry.helpers.js';

afterEach(() => {
    vi.restoreAllMocks();
});

const expire = (options: Parameters<typeof holdsService.expireOverdue>[0] = {}) =>
    holdsService.expireOverdue({ now: NOW, ...options });

describe('expireOverdue', () => {
    it('ends an overdue active hold as expired, sets endedAt and returns the stock', async () => {
        const { event, holds } = await insertOverdueHolds(1, { qtyEach: 3, tierQuantity: 100 });
        expect(await remainingGa(event._id)).toBe(97);

        const result = await expire();

        expect(result).toEqual({ scanned: 1, expired: 1, skipped: 0, failed: 0, more: false });
        const stored = await holdOf((holds[0] as { _id: mongoose.Types.ObjectId })._id);
        expect(stored).toMatchObject({ status: 'expired', endedAt: NOW });
        expect(await remainingGa(event._id)).toBe(100);
        await expectConserved(event._id);
    });

    it('leaves holds that are not due, paid, released or already expired as they are', async () => {
        const { event } = await insertEventWithHeld([gaLine(1)], {
            expiresAt: minutesFrom(NOW, 5),
        });
        const others = [
            buildHold({ eventId: event._id, expiresAt: minutesFrom(NOW, -5), status: 'paid' }),
            buildHold({
                eventId: event._id,
                expiresAt: minutesFrom(NOW, -5),
                status: 'released',
                endedAt: minutesFrom(NOW, -4),
            }),
            buildHold({
                eventId: event._id,
                expiresAt: minutesFrom(NOW, -5),
                status: 'expired',
                endedAt: minutesFrom(NOW, -4),
            }),
        ];
        await mongoose.connection.collection('holds').insertMany(others.map((h) => ({ ...h })));
        const before = await remainingGa(event._id);

        const result = await expire();

        expect(result).toMatchObject({ scanned: 0, expired: 0, failed: 0, more: false });
        expect(await remainingGa(event._id)).toBe(before);
        expect(await countByStatus()).toEqual({ active: 1, paid: 1, released: 1, expired: 1 });
        const paid = await holdOf(others[0]?._id as mongoose.Types.ObjectId);
        expect(paid).not.toHaveProperty('endedAt');
    });

    it('does not end a hold at the instant before its deadline, and ends it at the deadline', async () => {
        const { event, hold } = await insertEventWithHeld([gaLine(2)], { expiresAt: NOW });

        const early = await holdsService.expireOverdue({ now: new Date(NOW.getTime() - 1) });
        expect(early.expired).toBe(0);
        expect(await remainingGa(event._id)).toBe(QUANTITY - 2);

        const due = await holdsService.expireOverdue({ now: NOW });
        expect(due.expired).toBe(1);
        expect(await holdOf(hold._id)).toMatchObject({ status: 'expired' });
        expect(await remainingGa(event._id)).toBe(QUANTITY);
    });

    it('a second run is a no-op: the stock returns once', async () => {
        const { event } = await insertOverdueHolds(4, { qtyEach: 2, tierQuantity: 100 });

        const first = await expire();
        const second = await expire();

        expect(first.expired).toBe(4);
        expect(second).toEqual({ scanned: 0, expired: 0, skipped: 0, failed: 0, more: false });
        expect(await remainingGa(event._id)).toBe(100);
        await expectConserved(event._id);
    });

    it('is bounded per run: 250 overdue holds, batches of 100, 2 batches -> 200 now, the rest next run', async () => {
        const { event } = await insertOverdueHolds(250);

        const first = await expire({ batchSize: 100, maxBatches: 2 });
        expect(first).toMatchObject({ scanned: 200, expired: 200, failed: 0, more: true });
        expect(await countByStatus()).toEqual({ active: 50, expired: 200 });
        expect(await remainingGa(event._id)).toBe(400 - 50);
        await expectConserved(event._id);

        const second = await expire({ batchSize: 100, maxBatches: 2 });
        expect(second).toMatchObject({ scanned: 50, expired: 50, more: false });
        expect(await countByStatus()).toEqual({ expired: 250 });
        expect(await remainingGa(event._id)).toBe(400);
        await expectConserved(event._id);
    });

    it('ends the oldest deadlines first', async () => {
        const { holds } = await insertOverdueHolds(5);

        await expire({ batchSize: 2, maxBatches: 1 });

        const oldest = [...holds].sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime());
        const states = await Promise.all(oldest.map((h) => holdOf(h._id)));
        expect(states.map((s) => s?.status)).toEqual([
            'expired',
            'expired',
            'active',
            'active',
            'active',
        ]);
    });

    it('one hold that fails stays active; the others expire; the next run ends it', async () => {
        const { event, holds } = await insertOverdueHolds(3, { tierQuantity: 100 });
        const failing = [...holds].sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime())[1];
        const real = eventsService.returnStock.bind(eventsService);
        let calls = 0;
        vi.spyOn(eventsService, 'returnStock').mockImplementation(async (...args) => {
            calls += 1;
            if (calls === 2) throw new Error('boom: SENTINEL mongodb://user:pw@host');
            return real(...args);
        });

        const first = await expire();

        expect(first).toMatchObject({ scanned: 3, expired: 2, failed: 1, more: false });
        // The failed attempt rolled back: still active, no endedAt, its tickets still held
        expect(await holdOf(failing?._id as mongoose.Types.ObjectId)).toMatchObject({
            status: 'active',
        });
        expect(await holdOf(failing?._id as mongoose.Types.ObjectId)).not.toHaveProperty('endedAt');
        expect(await remainingGa(event._id)).toBe(100 - 3 + 2);
        expect(await countByStatus()).toEqual({ active: 1, expired: 2 });

        vi.restoreAllMocks();
        const second = await expire();
        expect(second).toMatchObject({ scanned: 1, expired: 1, failed: 0 });
        expect(await remainingGa(event._id)).toBe(100);
        await expectConserved(event._id);
    });

    it('stops after a batch where every hold failed (a database fault): no retry loop, the rest waits for the next run', async () => {
        await insertOverdueHolds(3);
        const spy = vi.spyOn(eventsService, 'returnStock').mockRejectedValue(new Error('down'));

        const result = await expire({ batchSize: 2, maxBatches: 10 });

        expect(result).toMatchObject({ scanned: 2, expired: 0, failed: 2, more: false });
        expect(spy).toHaveBeenCalledTimes(2);
        expect(await countByStatus()).toEqual({ active: 3 });
    });

    it('idle period: a hold overdue by 2 days is ended by one run and its stock returns once', async () => {
        const { event, hold } = await insertEventWithHeld([gaLine(4)], {
            expiresAt: minutesFrom(NOW, -2 * 24 * 60),
        });

        const result = await expire();
        await expire();

        expect(result.expired).toBe(1);
        expect(await holdOf(hold._id)).toMatchObject({ status: 'expired' });
        expect(await remainingGa(event._id)).toBe(QUANTITY);
        await expectConserved(event._id);
    });

    it('writes no payment, booking or refund document', async () => {
        await insertOverdueHolds(2);
        await expire();
        for (const name of ['payments', 'bookings']) {
            expect(await mongoose.connection.collection(name).countDocuments()).toBe(0);
        }
    });
});
