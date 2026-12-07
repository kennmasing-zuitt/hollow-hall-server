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

// Takes tickets for a hold (statechart rules 1 and 2): one conditional `$inc` that matches only
// while every named tier still has at least the wanted quantity, so `remaining` never goes below
// 0 and the whole take is all-or-nothing. It also matches only an event that is on sale, so a hold
// that raced the event cancel (EBS-67) takes nothing. `false` means nothing changed (a tier is
// missing, is an enquiry tier, is short, or the event is not on sale). The caller runs it in the
// hold's transaction.
export async function reserveStock(
    eventId: unknown,
    lines: StockLine[],
    session: ClientSession,
): Promise<boolean> {
    const perTier = new Map<string, number>();
    for (const line of lines) perTier.set(line.tierId, (perTier.get(line.tierId) ?? 0) + line.qty);
    if (perTier.size === 0) return true;

    const inc: Record<string, number> = {};
    const arrayFilters: Record<string, string>[] = [];
    const conditions: Record<string, unknown>[] = [];
    for (const [tierId, qty] of perTier) {
        const name = `t${arrayFilters.length}`;
        inc[`tiers.$[${name}].remaining`] = -qty;
        arrayFilters.push({ [`${name}.id`]: tierId });
        conditions.push({ tiers: { $elemMatch: { id: tierId, remaining: { $gte: qty } } } });
    }

    const result = await EventModel.updateOne(
        { _id: eventId, status: 'on_sale', $and: conditions },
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

// A confirmed booking was cancelled: its sold tickets go back to `remaining`. The update matches
// only an event whose every named tier still has at least that many sold, so `sold` never goes
// below 0 and the whole release is all-or-nothing. `false` means nothing changed (statechart rule 2).
export async function releaseSold(
    eventId: unknown,
    lines: StockLine[],
    session: ClientSession,
): Promise<boolean> {
    const perTier = new Map<string, number>();
    for (const line of lines) perTier.set(line.tierId, (perTier.get(line.tierId) ?? 0) + line.qty);
    if (perTier.size === 0) return true;

    const inc: Record<string, number> = {};
    const arrayFilters: Record<string, string>[] = [];
    const conditions: Record<string, unknown>[] = [];
    for (const [tierId, qty] of perTier) {
        const name = `t${arrayFilters.length}`;
        inc[`tiers.$[${name}].sold`] = -qty;
        inc[`tiers.$[${name}].remaining`] = qty;
        arrayFilters.push({ [`${name}.id`]: tierId });
        conditions.push({ tiers: { $elemMatch: { id: tierId, sold: { $gte: qty } } } });
    }

    const result = await EventModel.updateOne(
        { _id: eventId, $and: conditions },
        { $inc: inc },
        { session, arrayFilters },
    );
    return result.matchedCount === 1;
}
