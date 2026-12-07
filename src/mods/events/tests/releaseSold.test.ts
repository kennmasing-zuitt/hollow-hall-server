import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { withTransaction } from '../../../core/db/withTransaction.js';
import { buildTier, insertEvent, type EventDoc } from '../../../tests/fixtures/index.js';
import { eventsService } from '../service/index.js';

type Counts = Record<string, { sold: number; remaining: number | null }>;

const countsOf = async (event: EventDoc): Promise<Counts> => {
    const doc = await mongoose.connection.collection('events').findOne({ _id: event._id });
    const tiers = (doc?.tiers ?? []) as { id: string; sold: number; remaining: number | null }[];
    return Object.fromEntries(tiers.map((t) => [t.id, { sold: t.sold, remaining: t.remaining }]));
};

const release = (event: EventDoc, lines: { tierId: string; qty: number }[]): Promise<boolean> =>
    withTransaction(async (session) => {
        try {
            await eventsService.releaseSoldStock(event._id, lines, session);
            return true;
        } catch {
            return false;
        }
    });

// GA 10 with 4 sold; VIP 2 with 1 sold
const twoTiers = (): Promise<EventDoc> =>
    insertEvent({
        tiers: [
            buildTier({ quantity: 10, sold: 4 }),
            buildTier({ id: 'vip', name: 'VIP', type: 'vip', quantity: 2, sold: 1, sortOrder: 2 }),
        ],
    });

describe('eventsService.releaseSoldStock', () => {
    it('moves sold back to remaining for every tier in one write', async () => {
        const event = await twoTiers();

        const ok = await release(event, [
            { tierId: 'ga', qty: 3 },
            { tierId: 'vip', qty: 1 },
        ]);

        expect(ok).toBe(true);
        expect(await countsOf(event)).toEqual({
            ga: { sold: 1, remaining: 9 },
            vip: { sold: 0, remaining: 2 },
        });
    });

    it('adds the same tier named twice', async () => {
        const event = await twoTiers();

        expect(
            await release(event, [
                { tierId: 'ga', qty: 1 },
                { tierId: 'ga', qty: 2 },
            ]),
        ).toBe(true);

        expect((await countsOf(event)).ga).toEqual({ sold: 1, remaining: 9 });
    });

    it('never takes sold below 0: more than was sold changes nothing (rule 2)', async () => {
        const event = await twoTiers();

        expect(await release(event, [{ tierId: 'ga', qty: 5 }])).toBe(false);
        expect(await release(event, [{ tierId: 'vip', qty: 2 }])).toBe(false);

        expect(await countsOf(event)).toEqual({
            ga: { sold: 4, remaining: 6 },
            vip: { sold: 1, remaining: 1 },
        });
    });

    it('is all or nothing: one short tier leaves the other tier alone', async () => {
        const event = await twoTiers();

        const ok = await release(event, [
            { tierId: 'ga', qty: 2 },
            { tierId: 'vip', qty: 2 },
        ]);

        expect(ok).toBe(false);
        expect(await countsOf(event)).toEqual({
            ga: { sold: 4, remaining: 6 },
            vip: { sold: 1, remaining: 1 },
        });
    });

    it('a tier that is not on the event fails and changes nothing', async () => {
        const event = await twoTiers();

        expect(await release(event, [{ tierId: 'gone', qty: 1 }])).toBe(false);
        expect(
            await release(event, [
                { tierId: 'ga', qty: 1 },
                { tierId: 'gone', qty: 1 },
            ]),
        ).toBe(false);

        expect((await countsOf(event)).ga).toEqual({ sold: 4, remaining: 6 });
    });

    it('releases nothing for an empty order, and remaining never passes the quantity', async () => {
        const event = await twoTiers();

        expect(await release(event, [])).toBe(true);
        expect(await release(event, [{ tierId: 'ga', qty: 4 }])).toBe(true);

        expect((await countsOf(event)).ga).toEqual({ sold: 0, remaining: 10 });
        expect(await release(event, [{ tierId: 'ga', qty: 1 }])).toBe(false);
        expect((await countsOf(event)).ga).toEqual({ sold: 0, remaining: 10 });
    });
});
