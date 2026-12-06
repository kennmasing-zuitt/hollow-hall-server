import type { EventRecord } from '../../db/event.types.js';
import { eventsRepository } from '../../db/repository/index.js';

// The event that holds the Pick of the week now (published, listed, not started), or null.
export const getAdminPick = async (now: Date = new Date()): Promise<EventRecord | null> =>
    eventsRepository.findCurrentPick(now);
