import type { ClientSession } from 'mongoose';
import { EventModel } from '../event.model.js';
import type { EventSummary } from '../event.types.js';

// Title, start time and venue of events by id, any status. For admin reads that join an event
// into another record (the enquiry inbox); one query for the whole page.
export const findSummaries = async (
    ids: readonly unknown[],
    session?: ClientSession,
): Promise<EventSummary[]> => {
    if (ids.length === 0) return [];
    return EventModel.find({ _id: { $in: ids } }, { title: 1, startsAt: 1, venue: 1 })
        .session(session ?? null)
        .lean<EventSummary[]>();
};
