import mongoose from 'mongoose';
import {
    buildEvent,
    buildHold,
    buildTier,
    type EventDoc,
    type HoldDoc,
} from '../../../tests/fixtures/index.js';
import { gaLine } from './holds.helpers.js';

export const NOW = new Date('2026-12-06T02:00:00.000Z');
export const minutesFrom = (base: Date, minutes: number): Date =>
    new Date(base.getTime() + minutes * 60_000);

export interface OverdueFixture {
    event: EventDoc;
    holds: HoldDoc[];
}

// An on-sale event with one GA tier of `tierQuantity` tickets and `count` active holds of
// `qtyEach` tickets each, all past their deadline at NOW. Stock is as the holds left it, so
// remaining + held + sold = quantity (statechart rule 1) before any expiry.
export async function insertOverdueHolds(
    count: number,
    { qtyEach = 1, tierQuantity = 400, overdueMinutes = 5 } = {},
): Promise<OverdueFixture> {
    const event = buildEvent({
        tiers: [buildTier({ quantity: tierQuantity, remaining: tierQuantity - count * qtyEach })],
    });
    await mongoose.connection.collection('events').insertOne({ ...event });
    const holds = Array.from({ length: count }, (_, i) =>
        buildHold({
            eventId: event._id,
            items: [gaLine(qtyEach)],
            // Distinct deadlines: the scan takes the oldest first
            expiresAt: minutesFrom(NOW, -overdueMinutes - i / 60),
            createdAt: minutesFrom(NOW, -60),
        }),
    );
    if (holds.length) {
        await mongoose.connection.collection('holds').insertMany(holds.map((h) => ({ ...h })));
    }
    return { event, holds };
}

export const remainingGa = async (eventId: mongoose.Types.ObjectId): Promise<number> => {
    const doc = await mongoose.connection.collection('events').findOne({ _id: eventId });
    return (doc?.tiers as { id: string; remaining: number }[]).find((t) => t.id === 'ga')
        ?.remaining as number;
};

export const countByStatus = async (): Promise<Record<string, number>> => {
    const rows = await mongoose.connection
        .collection('holds')
        .aggregate<{ _id: string; n: number }>([{ $group: { _id: '$status', n: { $sum: 1 } } }])
        .toArray();
    return Object.fromEntries(rows.map((r) => [r._id, r.n]));
};
