import type { ClientSession, Types } from 'mongoose';
import { EventModel } from '../event.model.js';

// One page of the ids of cancelled events, in id order. `after` is the last id of the page before.
// The cancel sweeper walks them to finish work a restart interrupted. Uses the
// `status_1_visibility_1_startsAt_1` index prefix.
export const listCancelledIds = async (
    limit: number,
    after?: string,
    session?: ClientSession,
): Promise<string[]> => {
    const rows = await EventModel.find(
        { status: 'cancelled', ...(after ? { _id: { $gt: after } } : {}) },
        { _id: 1 },
    )
        .sort({ _id: 1 })
        .limit(limit)
        .session(session ?? null)
        .lean<{ _id: Types.ObjectId }[]>();
    return rows.map((row) => String(row._id));
};
