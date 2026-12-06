import type { EventRecord } from '../db/event.types.js';
import { eventsRepository } from '../db/repository/index.js';

// /events is one unbounded list, so it stops at 100. Paging is /events/search.
export const UPCOMING_LIMIT = 100;

// Upcoming listed events, earliest first (cancelled ones included, marked by their status).
export const listUpcoming = async (now: Date): Promise<EventRecord[]> =>
    eventsRepository.listUpcomingListed({ now, limit: UPCOMING_LIMIT });
