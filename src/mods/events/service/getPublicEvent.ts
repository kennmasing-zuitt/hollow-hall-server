import type { ClientSession } from 'mongoose';
import { NotFoundError } from '../../../shared/errors/AppError.js';
import type { EventRecord } from '../db/event.types.js';
import { eventsRepository } from '../db/repository/index.js';

// One event by id. Unlisted events are found by their link; drafts never are. Holds read it
// inside their transaction (`session`), so the price and the stock they use are the ones they write against.
export const getPublicEvent = async (id: string, session?: ClientSession): Promise<EventRecord> => {
    const event = await eventsRepository.findPublicById(id, session);
    if (!event) throw new NotFoundError('Event not found.');
    return event;
};
