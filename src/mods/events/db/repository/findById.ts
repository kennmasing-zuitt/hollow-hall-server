import type { ClientSession } from 'mongoose';
import { EventModel } from '../event.model.js';
import type { EventRecord } from '../event.types.js';

// Any status, drafts included: for the admin routes only (the public read is findPublicById).
export const findById = async (
    id: string,
    session?: ClientSession,
): Promise<EventRecord | null> => {
    return EventModel.findById(id)
        .session(session ?? null)
        .lean<EventRecord>();
};
