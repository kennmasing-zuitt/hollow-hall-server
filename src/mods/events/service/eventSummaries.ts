import type { EventSummary } from '../db/event.types.js';
import { eventsRepository } from '../db/repository/index.js';

// Title, start time and venue of the given events, by id (any status, so a cancelled or draft
// event still shows in an admin screen). Events that do not exist are left out.
export const eventSummaries = async (ids: readonly unknown[]): Promise<EventSummary[]> =>
    eventsRepository.findSummaries(ids);
