import mongoose from 'mongoose';
import {
    buildEvent,
    buildTier,
    insertHold,
    newId,
    type EventDoc,
    type HoldDoc,
    type OrderLine,
    type TierDoc,
} from '../../../tests/fixtures/index.js';

export const QUANTITY = 100;

export interface HeldFixture {
    event: EventDoc;
    hold: HoldDoc;
}

export const gaLine = (qty: number): OrderLine => ({
    tierId: 'ga',
    name: 'General Admission',
    qty,
    unitPriceCentavos: 150_000,
    inclusions: [],
});

export const vipLine = (qty: number): OrderLine => ({
    tierId: 'vip',
    name: 'VIP',
    qty,
    unitPriceCentavos: 450_000,
    inclusions: ['Lounge access', 'Meet and greet'],
});

// An on-sale event with a GA tier and a VIP tier (100 tickets each) and one active hold of the
// given lines. Stock is as the hold left it (statechart rule 1): `remaining` lost the held
// tickets, nothing is sold yet.
export async function insertEventWithHeld(
    lines: OrderLine[] = [gaLine(2)],
    overrides: Partial<HoldDoc> = {},
): Promise<HeldFixture> {
    const heldBy = (id: string): number =>
        lines.filter((line) => line.tierId === id).reduce((n, line) => n + line.qty, 0);
    const tiers: TierDoc[] = [
        buildTier({ id: 'ga', remaining: QUANTITY - heldBy('ga') }),
        buildTier({
            id: 'vip',
            name: 'VIP',
            type: 'vip',
            priceCentavos: 450_000,
            inclusions: ['Lounge access', 'Meet and greet'],
            sortOrder: 2,
            remaining: QUANTITY - heldBy('vip'),
        }),
    ];
    const event = buildEvent({ tiers });
    await mongoose.connection.collection('events').insertOne({ ...event });
    const hold = await insertHold({ eventId: event._id, items: lines, ...overrides });
    return { event, hold };
}

export type TierCounts = { quantity: number; sold: number; remaining: number };

export async function tierCounts(
    eventId: mongoose.Types.ObjectId,
): Promise<Record<string, TierCounts>> {
    const doc = await mongoose.connection.collection('events').findOne({ _id: eventId });
    const tiers = (doc?.tiers ?? []) as (TierCounts & { id: string })[];
    return Object.fromEntries(
        tiers.map((t) => [t.id, { quantity: t.quantity, sold: t.sold, remaining: t.remaining }]),
    );
}

// Statechart rule 1: every ticket of a tier is sold, held by an active hold, or available.
export async function expectConserved(eventId: mongoose.Types.ObjectId): Promise<void> {
    const counts = await tierCounts(eventId);
    const holds = await mongoose.connection
        .collection('holds')
        .find({ eventId, status: 'active' })
        .toArray();
    for (const [id, tier] of Object.entries(counts)) {
        const held = holds
            .flatMap((hold) => hold.items as { tierId: string; qty: number }[])
            .filter((line) => line.tierId === id)
            .reduce((n, line) => n + line.qty, 0);
        if (tier.sold + held + tier.remaining !== tier.quantity) {
            throw new Error(
                `Tier ${id}: sold ${tier.sold} + held ${held} + remaining ${tier.remaining} is not ${tier.quantity}`,
            );
        }
        if (tier.remaining > tier.quantity) throw new Error(`Tier ${id} is oversold`);
    }
}

export const holdOf = async (
    id: mongoose.Types.ObjectId,
): Promise<Record<string, unknown> | null> =>
    mongoose.connection.collection('holds').findOne({ _id: id });

export { newId };
