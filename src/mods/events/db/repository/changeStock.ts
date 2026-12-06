import type { ClientSession } from 'mongoose';
import { EventModel } from '../event.model.js';

export interface StockLine {
    tierId: string;
    qty: number;
}

// One conditional `$inc` of `field` for every tier line at once. It matches only an event that
// still has every named tier, so a missing tier changes nothing and is reported (false).
async function incTiers(
    eventId: unknown,
    lines: StockLine[],
    field: 'remaining' | 'sold',
    session: ClientSession,
): Promise<boolean> {
    // The same tier twice is added together: one array filter per tier
    const perTier = new Map<string, number>();
    for (const line of lines) perTier.set(line.tierId, (perTier.get(line.tierId) ?? 0) + line.qty);
    if (perTier.size === 0) return true;

    const inc: Record<string, number> = {};
    const arrayFilters: Record<string, string>[] = [];
    for (const [tierId, qty] of perTier) {
        const name = `t${arrayFilters.length}`;
        inc[`tiers.$[${name}].${field}`] = qty;
        arrayFilters.push({ [`${name}.id`]: tierId });
    }

    const result = await EventModel.updateOne(
        {
            _id: eventId,
            $and: [...perTier.keys()].map((tierId) => ({ tiers: { $elemMatch: { id: tierId } } })),
        },
        { $inc: inc },
        { session, arrayFilters },
    );
    return result.matchedCount === 1;
}

// A hold ended: its tickets go back to `remaining` (statechart rule 1). The caller runs it in
// the same transaction as the hold's status change, so the stock comes back exactly once.
export const returnStock = (
    eventId: unknown,
    lines: StockLine[],
    session: ClientSession,
): Promise<boolean> => incTiers(eventId, lines, 'remaining', session);

// A hold was paid: its tickets become sold. `remaining` already lost them when the hold was
// made, so it does not change.
export const commitStock = (
    eventId: unknown,
    lines: StockLine[],
    session: ClientSession,
): Promise<boolean> => incTiers(eventId, lines, 'sold', session);
