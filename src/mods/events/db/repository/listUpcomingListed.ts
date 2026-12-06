import type { ClientSession } from 'mongoose';
import { EventModel } from '../event.model.js';
import type { EventRecord } from '../event.types.js';
import { listedUpcoming } from './filters.js';

export interface ListUpcomingFilter {
    now: Date;
    category?: string;
    venueLabel?: string;
    limit: number;
}

// Listed means visibility public and status on_sale or cancelled (a cancelled event stays
// visible, marked as such). Earliest first. `startsAt >= now` is the "upcoming" rule.
// The filter values are plain strings the DTO has already checked, never operators.
export const listUpcomingListed = async (
    { now, category, venueLabel, limit }: ListUpcomingFilter,
    session?: ClientSession,
): Promise<EventRecord[]> => {
    return EventModel.find({
        ...listedUpcoming(now),
        ...(category ? { category: { $eq: category } } : {}),
        ...(venueLabel ? { 'venue.label': { $eq: venueLabel } } : {}),
    })
        .sort({ startsAt: 1, _id: 1 })
        .limit(limit)
        .session(session ?? null)
        .lean<EventRecord[]>();
};
