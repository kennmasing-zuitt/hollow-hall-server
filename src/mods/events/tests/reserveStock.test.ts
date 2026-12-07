import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { withTransaction } from '../../../core/db/withTransaction.js';
import { buildTier, insertEvent, type EventDoc } from '../../../tests/fixtures/index.js';
import { skyboxTier } from '../../enquiries/tests/enquiries.helpers.js';
import { eventsService } from '../service/index.js';

const remainingOf = async (event: EventDoc): Promise<Record<string, number | null>> => {
    const doc = await mongoose.connection.collection('events').findOne({ _id: event._id });
    const tiers = (doc?.tiers ?? []) as { id: string; remaining: number | null }[];
    return Object.fromEntries(tiers.map((t) => [t.id, t.remaining]));
};

const reserve = (event: EventDoc, lines: { tierId: string; qty: number }[]): Promise<boolean> =>
    withTransaction((session) => eventsService.reserveStock(event._id, lines, session));

const twoTiers = (): Promise<EventDoc> =>
    insertEvent({
        tiers: [
            buildTier({ quantity: 5 }),
            buildTier({ id: 'vip', name: 'VIP', type: 'vip', quantity: 2, sortOrder: 2 }),
        ],
    });

describe('eventsService.reserveStock', () => {
    it('takes the tickets of every tier in one write', async () => {
        const event = await twoTiers();
        expect(
            await reserve(event, [
                { tierId: 'ga', qty: 3 },
                { tierId: 'vip', qty: 1 },
            ]),
        ).toBe(true);
        expect(await remainingOf(event)).toEqual({ ga: 2, vip: 1 });
    });

    it('takes nothing from an event that is cancelled or a draft (a hold that raced the event cancel, EBS-67)', async () => {
        for (const status of ['cancelled', 'draft'] as const) {
            const event = await twoTiers();
            await mongoose.connection
                .collection('events')
                .updateOne({ _id: event._id }, { $set: { status } });

            expect(await reserve(event, [{ tierId: 'ga', qty: 1 }])).toBe(false);
            expect(await remainingOf(event)).toEqual({ ga: 5, vip: 2 });
        }
    });

    it('takes nothing when one tier is short (all or nothing)', async () => {
        const event = await twoTiers();
        expect(
            await reserve(event, [
                { tierId: 'ga', qty: 3 },
                { tierId: 'vip', qty: 3 },
            ]),
        ).toBe(false);
        expect(await remainingOf(event)).toEqual({ ga: 5, vip: 2 });
    });

    it('takes exactly what is left and never goes below 0', async () => {
        const event = await twoTiers();
        expect(await reserve(event, [{ tierId: 'vip', qty: 2 }])).toBe(true);
        expect(await reserve(event, [{ tierId: 'vip', qty: 1 }])).toBe(false);
        expect(await remainingOf(event)).toEqual({ ga: 5, vip: 0 });
    });

    it('adds the same tier twice, and refuses an unknown tier, an enquiry tier and no lines changes', async () => {
        const event = await insertEvent({ tiers: [buildTier({ quantity: 4 }), skyboxTier()] });
        expect(
            await reserve(event, [
                { tierId: 'ga', qty: 2 },
                { tierId: 'ga', qty: 3 },
            ]),
        ).toBe(false);
        expect(await reserve(event, [{ tierId: 'nope', qty: 1 }])).toBe(false);
        expect(await reserve(event, [{ tierId: 'skybox', qty: 1 }])).toBe(false);
        expect(await reserve(event, [])).toBe(true);
        expect(await reserve(event, [{ tierId: 'ga', qty: 2 }, { tierId: 'ga', qty: 2 }])).toBe(true); // prettier-ignore
        expect(await remainingOf(event)).toEqual({ ga: 0, skybox: null });
    });

    it('lets only the competing writers that fit win, under 10 parallel reserves of 1 for 4 left', async () => {
        const event = await insertEvent({ tiers: [buildTier({ quantity: 4 })] });
        const results = await Promise.all(
            Array.from({ length: 10 }, () => reserve(event, [{ tierId: 'ga', qty: 1 }])),
        );
        expect(results.filter(Boolean)).toHaveLength(4);
        expect(await remainingOf(event)).toEqual({ ga: 0 });
    });
});
