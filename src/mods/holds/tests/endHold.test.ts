import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { insertHold } from '../../../tests/fixtures/index.js';
import { withTransaction } from '../../../core/db/withTransaction.js';
import { holdsService } from '../service/index.js';
import {
    QUANTITY,
    expectConserved,
    gaLine,
    holdOf,
    insertEventWithHeld,
    tierCounts,
    vipLine,
} from './holds.helpers.js';

type Reason = 'expired' | 'released';
const end = (id: mongoose.Types.ObjectId, reason: Reason): Promise<boolean> =>
    withTransaction((session) => holdsService.endHold(id, reason, session));

describe('endHold', () => {
    it.each<Reason>(['expired', 'released'])(
        'ends an active hold as %s, sets endedAt and returns its tickets in the same transaction',
        async (reason) => {
            const { event, hold } = await insertEventWithHeld([gaLine(2), vipLine(3)]);
            expect(await tierCounts(event._id)).toMatchObject({
                ga: { remaining: QUANTITY - 2, sold: 0 },
                vip: { remaining: QUANTITY - 3, sold: 0 },
            });
            await expectConserved(event._id);

            expect(await end(hold._id, reason)).toBe(true);

            const stored = await holdOf(hold._id);
            expect(stored).toMatchObject({ status: reason });
            expect(stored?.endedAt).toBeInstanceOf(Date);
            expect(await tierCounts(event._id)).toMatchObject({
                ga: { remaining: QUANTITY, sold: 0 },
                vip: { remaining: QUANTITY, sold: 0 },
            });
            await expectConserved(event._id);
        },
    );

    it('uses the time it is given for endedAt', async () => {
        const { hold } = await insertEventWithHeld();
        const at = new Date('2026-12-06T02:00:00Z');
        await withTransaction((session) => holdsService.endHold(hold._id, 'expired', session, at));
        expect((await holdOf(hold._id))?.endedAt).toEqual(at);
    });

    it('returns false and changes nothing for a hold that already ended', async () => {
        const { event, hold } = await insertEventWithHeld();
        expect(await end(hold._id, 'expired')).toBe(true);

        expect(await end(hold._id, 'expired')).toBe(false);
        expect(await end(hold._id, 'released')).toBe(false);

        expect(await holdOf(hold._id)).toMatchObject({ status: 'expired' });
        expect((await tierCounts(event._id)).ga).toMatchObject({ remaining: QUANTITY });
    });

    it('never ends a paid hold: it has no endedAt and its tickets stay sold', async () => {
        const { event, hold } = await insertEventWithHeld([gaLine(2)], { status: 'paid' });
        await mongoose.connection
            .collection('events')
            .updateOne({ _id: event._id }, { $set: { 'tiers.0.sold': 2 } });

        expect(await end(hold._id, 'expired')).toBe(false);
        expect(await end(hold._id, 'released')).toBe(false);

        const stored = await holdOf(hold._id);
        expect(stored).toMatchObject({ status: 'paid' });
        expect(stored).not.toHaveProperty('endedAt');
        expect((await tierCounts(event._id)).ga).toMatchObject({
            sold: 2,
            remaining: QUANTITY - 2,
        });
    });

    it('returns the stock once when expire and release compete (statechart rules 1 and 2)', async () => {
        const { event, hold } = await insertEventWithHeld([gaLine(3), vipLine(2)]);

        const reasons: Reason[] = Array.from({ length: 12 }, (_, i) =>
            i % 2 ? 'released' : 'expired',
        );
        const results = await Promise.all(reasons.map((reason) => end(hold._id, reason)));

        expect(results.filter(Boolean)).toHaveLength(1);
        const counts = await tierCounts(event._id);
        expect(counts.ga).toMatchObject({ remaining: QUANTITY });
        expect(counts.vip).toMatchObject({ remaining: QUANTITY });
        for (const tier of Object.values(counts))
            expect(tier.remaining).toBeLessThanOrEqual(tier.quantity);
        await expectConserved(event._id);
    });

    it('ends two different holds of one event without losing either return', async () => {
        const { event, hold: first } = await insertEventWithHeld([gaLine(2)]);
        const second = await insertHold({ eventId: event._id, items: [gaLine(4)] });
        // both holds hold stock: 6 tickets are out of `remaining`
        await mongoose.connection
            .collection('events')
            .updateOne({ _id: event._id }, { $set: { 'tiers.0.remaining': QUANTITY - 6 } });
        await expectConserved(event._id);

        await Promise.all([end(first._id, 'expired'), end(second._id, 'released')]);

        expect((await tierCounts(event._id)).ga).toMatchObject({ remaining: QUANTITY });
        await expectConserved(event._id);
    });

    it('rolls the hold back when the transaction aborts after it ended', async () => {
        const { event, hold } = await insertEventWithHeld([gaLine(2)]);

        await expect(
            withTransaction(async (session) => {
                await holdsService.endHold(hold._id, 'expired', session);
                throw new Error('boom');
            }),
        ).rejects.toThrow('boom');

        const stored = await holdOf(hold._id);
        expect(stored).toMatchObject({ status: 'active' });
        expect(stored).not.toHaveProperty('endedAt');
        expect((await tierCounts(event._id)).ga).toMatchObject({ remaining: QUANTITY - 2 });
        await expectConserved(event._id);
    });

    it('aborts the whole transaction when the stock cannot go back (a tier is missing)', async () => {
        const { event, hold } = await insertEventWithHeld([gaLine(2)]);
        await mongoose.connection
            .collection('events')
            .updateOne({ _id: event._id }, { $set: { 'tiers.0.id': 'renamed' } });

        await expect(end(hold._id, 'expired')).rejects.toThrow(/could not be returned/);

        // the hold did not end without its stock coming back
        expect(await holdOf(hold._id)).toMatchObject({ status: 'active' });
    });

    it('leaves the ended hold for the TTL index: endedAt only on expired and released', async () => {
        const { hold } = await insertEventWithHeld();
        const holds = mongoose.connection.collection('holds');
        const indexes = await holds.listIndexes().toArray();
        const ttl = indexes.find((i) => i.name === 'endedAt_1');
        expect(ttl).toMatchObject({
            expireAfterSeconds: 30 * 24 * 60 * 60,
            partialFilterExpression: { status: { $in: ['expired', 'released'] } },
        });
        // an active or paid hold has no endedAt, so the partial TTL can never delete it
        expect(await holds.countDocuments({ _id: hold._id, endedAt: { $exists: true } })).toBe(0);
    });
});
