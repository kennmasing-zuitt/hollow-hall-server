import type { EventRecord, TierRecord } from '../db/event.types.js';

export type TierAvailability =
    'on_sale' | 'not_yet' | 'ended' | 'sold_out' | 'on_request' | 'event_closed';

type EventTiming = Pick<EventRecord, 'status' | 'startsAt'>;

// An event that is cancelled or has started cannot be bought, whatever its tiers say.
export const isEventClosed = (event: EventTiming, now: Date): boolean =>
    event.status !== 'on_sale' || event.startsAt.getTime() < now.getTime();

// Stock only: nothing left of a tier that has stock. An enquiry tier has none to run out of.
export const isTierSoldOut = (tier: Pick<TierRecord, 'type' | 'remaining'>): boolean =>
    tier.type !== 'enquire' && tier.remaining != null && tier.remaining <= 0;

// What a buyer can do with one tier right now. The server clock decides; the client never
// sends a time. Hold creation (EBS-61) reads this too.
export function tierAvailability(
    tier: Pick<TierRecord, 'type' | 'remaining' | 'salesStartAt' | 'salesEndAt'>,
    event: EventTiming,
    now: Date,
): TierAvailability {
    if (isEventClosed(event, now)) return 'event_closed';
    if (tier.type === 'enquire') return 'on_request';
    if (isTierSoldOut(tier)) return 'sold_out';
    if (tier.salesStartAt && now.getTime() < tier.salesStartAt.getTime()) return 'not_yet';
    if (tier.salesEndAt && now.getTime() >= tier.salesEndAt.getTime()) return 'ended';
    return 'on_sale';
}
