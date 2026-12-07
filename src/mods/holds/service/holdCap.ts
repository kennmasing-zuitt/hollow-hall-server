import type { EventRecord } from '../../events/db/event.types.js';

type CapEvent = Pick<EventRecord, 'startsAt' | 'tiers'>;

// The latest moment a hold may last (EBS-105, Kenneth 2026-12-07): never past the earliest
// applicable sales close of the tiers it holds, and where a tier has no close, never past the
// event start. So a hold cannot outlive the sale it was made in. Pure: the caller passes the live
// event. A tier id the event does not have is ignored (the pricing step refuses it); with no known
// tier the cap is the event start.
export function holdCapFor(event: CapEvent, tierIds: readonly string[]): Date {
    const start = event.startsAt.getTime();
    let cap = start;
    for (const tier of event.tiers) {
        if (!tierIds.includes(tier.id)) continue;
        cap = Math.min(cap, tier.salesEndAt?.getTime() ?? start);
    }
    return new Date(cap);
}

// The deadline of a hold: the wanted one, cut at the cap.
export const cappedExpiry = (wanted: Date, cap: Date): Date =>
    wanted.getTime() <= cap.getTime() ? wanted : cap;
