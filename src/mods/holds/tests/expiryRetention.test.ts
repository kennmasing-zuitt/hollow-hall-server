import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { buildHold } from '../../../tests/fixtures/index.js';
import { holdsService } from '../service/index.js';
import { QUANTITY, gaLine, holdOf, insertEventWithHeld } from './holds.helpers.js';
import { remainingGa } from './expiry.helpers.js';

const holds = () => mongoose.connection.collection('holds');

describe('hold retention (30-day TTL on ended holds)', () => {
    it('endedAt_1 is a 30-day TTL index that only matches expired and released holds', async () => {
        const index = (await holds().listIndexes().toArray()).find((i) => i.name === 'endedAt_1');

        expect(index).toBeDefined();
        expect(index?.key).toEqual({ endedAt: 1 });
        expect(index?.expireAfterSeconds).toBe(30 * 24 * 60 * 60);
        expect(index?.partialFilterExpression).toEqual({
            status: { $in: ['expired', 'released'] },
        });
    });

    it('active and paid holds never get endedAt, so the TTL cannot purge them', async () => {
        const { event } = await insertEventWithHeld([gaLine(1)]);
        const paid = buildHold({ eventId: event._id, status: 'paid' });
        await holds().insertOne({ ...paid });
        const old = new Date(Date.now() - 90 * 24 * 60 * 60_000);
        const overdue = buildHold({ eventId: event._id, expiresAt: old, createdAt: old });
        await holds().insertOne({ ...overdue });

        await holdsService.expireOverdue();

        expect(await holds().countDocuments({ status: 'active', endedAt: { $exists: true } })).toBe(
            0,
        );
        expect(await holdOf(paid._id)).not.toHaveProperty('endedAt');
        // Only the one that ended carries endedAt
        expect(await holds().countDocuments({ endedAt: { $exists: true } })).toBe(1);
        expect(await holdOf(overdue._id)).toMatchObject({ status: 'expired' });
    });

    it('the TTL never returns stock: deleting an ended hold leaves the event stock as it is', async () => {
        const { event, hold } = await insertEventWithHeld([gaLine(5)], {
            expiresAt: new Date(Date.now() - 60_000),
        });
        await holdsService.expireOverdue();
        expect(await remainingGa(event._id)).toBe(QUANTITY);

        // What the TTL monitor does when endedAt is 30 days old: it only deletes the document
        await holds().deleteOne({ _id: hold._id });

        expect(await remainingGa(event._id)).toBe(QUANTITY);
        expect(await holdsService.expireOverdue()).toMatchObject({ expired: 0 });
        expect(await remainingGa(event._id)).toBe(QUANTITY);
    });
});
