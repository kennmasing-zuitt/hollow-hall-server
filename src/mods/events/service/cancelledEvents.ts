import type { ClientSession } from 'mongoose';
import { eventsRepository } from '../db/repository/index.js';

// Is this event cancelled? `null` when there is no such event. Payments read it inside their own
// transaction: the cancel writes the event document, so a settle or a start that races the cancel
// retries and then sees `true` (EBS-67).
export async function isCancelled(
    eventId: unknown,
    session?: ClientSession,
): Promise<boolean | null> {
    const event = await eventsRepository.findById(String(eventId), session);
    return event ? event.status === 'cancelled' : null;
}

// One page of cancelled event ids, in id order (`after` = the last id of the page before)
export const listCancelledEventIds = (limit: number, after?: string): Promise<string[]> =>
    eventsRepository.listCancelledIds(limit, after);
