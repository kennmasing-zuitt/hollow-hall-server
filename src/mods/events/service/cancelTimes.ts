import type { ClientSession } from 'mongoose';
import { eventsRepository } from '../db/repository/index.js';

export interface CancelTimes {
    startsAt: Date;
    // Set when the admin moved the start of an on-sale event (EBS-105); never sent to a client
    rescheduledAt?: Date;
}

// The live start (and last reschedule) of events by id, for the buyer's cancel window. Events
// that do not exist are left out: the caller falls back to the booking's frozen start.
export async function getCancelTimes(
    ids: readonly unknown[],
    session?: ClientSession,
): Promise<Map<string, CancelTimes>> {
    const found = await eventsRepository.findCancelTimes(ids, session);
    return new Map(
        found.map((event) => [
            String(event._id),
            {
                startsAt: event.startsAt,
                ...(event.rescheduledAt ? { rescheduledAt: event.rescheduledAt } : {}),
            },
        ]),
    );
}
