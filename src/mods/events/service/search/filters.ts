import type { EventRecord } from '../../db/event.types.js';
import { dayFromIso, manilaDay } from '../time/manila.js';

export const WEEK_DAYS = 7;
export const MONTH_DAYS = 30;

export type When = 'any' | 'today' | 'week' | 'month' | 'date';
export type PriceBand = 'free' | 'under-1000' | '1000-3000' | '3000-plus';
export type Sort = 'soonest' | 'latest' | 'price';

// Lower case, no accents, single spaces: "Parañaque" matches "paranaque".
export function normalize(text: string): string {
    return text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

// True when the title or any act name contains the search text.
export function matchesQuery(event: Pick<EventRecord, 'title' | 'acts'>, q: string): boolean {
    const needle = normalize(q);
    if (!needle) return true;
    return [event.title, ...(event.acts ?? [])].some((name) => normalize(name).includes(needle));
}

// "week" is today plus the next 7 days, "month" today plus 30, "date" one Manila day.
// A "date" search with no date does not filter.
export function inWhen(
    event: Pick<EventRecord, 'startsAt'>,
    when: When,
    date: string | undefined,
    now: Date,
): boolean {
    if (when === 'any') return true;
    const days = manilaDay(event.startsAt) - manilaDay(now);
    if (when === 'today') return days === 0;
    if (when === 'week') return days >= 0 && days <= WEEK_DAYS;
    if (when === 'month') return days >= 0 && days <= MONTH_DAYS;
    if (!date) return true;
    return manilaDay(event.startsAt) === dayFromIso(date);
}

// The lowest ticket price in centavos, or null when no tier has a price (enquiry only).
export function lowestPriceCentavos(event: Pick<EventRecord, 'tiers'>): number | null {
    const prices = (event.tiers ?? [])
        .map((tier) => tier.priceCentavos)
        .filter((price): price is number => typeof price === 'number');
    return prices.length > 0 ? Math.min(...prices) : null;
}

// Bands are in pesos, applied to the lowest price. An event with no price only matches "any".
export function inPriceBand(
    event: Pick<EventRecord, 'tiers'>,
    band: PriceBand | undefined,
): boolean {
    if (!band) return true;
    const centavos = lowestPriceCentavos(event);
    if (centavos === null) return false;
    if (band === 'free') return centavos === 0;
    if (band === 'under-1000') return centavos > 0 && centavos < 100_000;
    if (band === '1000-3000') return centavos >= 100_000 && centavos <= 300_000;
    return centavos > 300_000;
}

const start = (event: Pick<EventRecord, 'startsAt'>): number => event.startsAt.getTime();

type Comparable = Pick<EventRecord, 'startsAt' | 'tiers'>;
export const SORTERS: Record<Sort, (a: Comparable, b: Comparable) => number> = {
    soonest: (a, b) => start(a) - start(b),
    latest: (a, b) => start(b) - start(a),
    price: (a, b) =>
        (lowestPriceCentavos(a) ?? Infinity) - (lowestPriceCentavos(b) ?? Infinity) ||
        start(a) - start(b),
};

// The pick first, other events next, cancelled events last.
export const rank = (event: Pick<EventRecord, 'status' | 'pick'>): number =>
    event.status === 'cancelled' ? 2 : event.pick ? 0 : 1;
