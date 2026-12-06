import { NotFoundError } from '../../../../shared/errors/AppError.js';
import type { EventRecord } from '../../db/event.types.js';
import { eventsRepository } from '../../db/repository/index.js';

// One event of any status (drafts too).
export const getAdminEvent = async (id: string): Promise<EventRecord> => {
    const event = await eventsRepository.findById(id);
    if (!event) throw new NotFoundError('Event not found.');
    return event;
};
