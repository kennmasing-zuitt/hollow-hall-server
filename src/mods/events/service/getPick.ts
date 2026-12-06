import type { EventRecord } from '../db/event.types.js';
import { eventsRepository } from '../db/repository/index.js';

// The team's Pick of the week, or null. A pick that is unlisted, cancelled, started or still a
// draft is not shown.
export const getPick = async (now: Date): Promise<EventRecord | null> =>
    eventsRepository.findCurrentPick(now);
