import type { ClientSession } from 'mongoose';
import { ConflictError, NotFoundError } from '../../../../shared/errors/AppError.js';
import { eventsRepository } from '../../db/repository/index.js';

// Step one of the admin event cancel (EBS-67): the event becomes `cancelled` and loses the pick,
// in the caller's transaction. 404 for an id that names nothing, 409 when it is already cancelled.
// This commit is the durable "work exists" marker: the holds and bookings of a cancelled event are
// the work list the bookings service drains afterwards. Nothing else about the event changes.
export async function markEventCancelled(id: string, session: ClientSession): Promise<void> {
    const stored = await eventsRepository.findById(id, session);
    if (!stored) throw new NotFoundError('Event not found.');
    if (stored.status === 'cancelled') throw new ConflictError('This event is already cancelled.');
    if (!(await eventsRepository.markCancelled(id, session))) {
        // Another cancel committed between the read and the write
        throw new ConflictError('This event is already cancelled.');
    }
}
