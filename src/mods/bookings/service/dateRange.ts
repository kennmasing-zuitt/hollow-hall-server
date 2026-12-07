// The admin date filter. A day is a Manila day (UTC+8, no daylight saving), as in the client's
// `bookingDateRange` (src/utils/adminBookings.js): `from` is midnight (PHT) of the first day and
// is included, `to` is midnight (PHT) after today and is not. "Last 7 days" and "Last 30 days"
// count today as one of the days.
export const DATE_FILTERS = ['all', 'today', '7d', '30d'] as const;
export type DateFilter = (typeof DATE_FILTERS)[number];

const DAY_MS = 24 * 60 * 60 * 1000;
const PHT_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAYS_BACK: Record<Exclude<DateFilter, 'all'>, number> = { today: 1, '7d': 7, '30d': 30 };

export interface DateRange {
    from: Date;
    to: Date;
}

// null for "all" (any time)
export function dateRange(key: DateFilter, now: Date): DateRange | null {
    if (key === 'all') return null;
    const today = Math.floor((now.getTime() + PHT_OFFSET_MS) / DAY_MS);
    const midnight = (day: number): Date => new Date(day * DAY_MS - PHT_OFFSET_MS);
    return { from: midnight(today - (DAYS_BACK[key] - 1)), to: midnight(today + 1) };
}
