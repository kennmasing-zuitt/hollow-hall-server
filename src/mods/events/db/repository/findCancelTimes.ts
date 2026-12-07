import type { ClientSession } from 'mongoose';
import { EventModel } from '../event.model.js';
import type { EventRecord } from '../event.types.js';

export type EventCancelTimes = Pick<EventRecord, '_id' | 'startsAt' | 'rescheduledAt'>;

// The two times the buyer's cancel window depends on, of events by id, any status. One query for
// a whole page of bookings.
export const findCancelTimes = async (
    ids: readonly unknown[],
    session?: ClientSession,
): Promise<EventCancelTimes[]> => {
    if (ids.length === 0) return [];
    return EventModel.find({ _id: { $in: ids } }, { startsAt: 1, rescheduledAt: 1 })
        .session(session ?? null)
        .lean<EventCancelTimes[]>();
};
