import { NotFoundError } from '../../../shared/errors/AppError.js';
import type { EventRecord } from '../db/event.types.js';
import { eventsRepository } from '../db/repository/index.js';

// One event by id. Unlisted events are found by their link; drafts never are.
export const getPublicEvent = async (id: string): Promise<EventRecord> => {
    const event = await eventsRepository.findPublicById(id);
    if (!event) throw new NotFoundError('Event not found.');
    return event;
};
