import type { ClientSession } from 'mongoose';
import { EventModel } from '../event.model.js';
import type { EventRecord } from '../event.types.js';
import { PUBLIC_STATUSES } from './filters.js';

// Drafts are never public: only on_sale and cancelled events can be read by their link.
// Unlisted events are found here too (the direct link works).
export const findPublicById = async (
    id: string,
    session?: ClientSession,
): Promise<EventRecord | null> => {
    return EventModel.findOne({ _id: id, status: { $in: PUBLIC_STATUSES } })
        .session(session ?? null)
        .lean<EventRecord>();
};
