import type { ClientSession } from 'mongoose';
import { EventModel } from '../event.model.js';
import type { EventRecord } from '../event.types.js';

// The event the team picked for the week, only while it can be bought and shown: published
// (on_sale), listed (public) and not started. The unique partial index allows one `pick: true`.
export const findCurrentPick = async (
    now: Date,
    session?: ClientSession,
): Promise<EventRecord | null> => {
    return EventModel.findOne({
        pick: true,
        status: 'on_sale',
        visibility: 'public',
        startsAt: { $gte: now },
    })
        .session(session ?? null)
        .lean<EventRecord>();
};
