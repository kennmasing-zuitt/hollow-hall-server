import type { ClientSession, Types } from 'mongoose';
import { HoldModel } from '../hold.model.js';

// The ids of the active holds of one event, at most `limit` (index `eventId_1_status_1`). Only ids
// are read. `exclude` keeps holds that were already tried in this run out of the next page (a
// hold under the payment lease, or one that failed, stays active and is tried again later).
export const findActiveIdsByEvent = async (
    eventId: Types.ObjectId | string,
    limit: number,
    exclude: Types.ObjectId[] = [],
    session?: ClientSession,
): Promise<Types.ObjectId[]> => {
    const rows = await HoldModel.find(
        {
            eventId,
            status: 'active' as const,
            ...(exclude.length ? { _id: { $nin: exclude } } : {}),
        },
        { _id: 1 },
    )
        .sort({ _id: 1 })
        .limit(limit)
        .session(session ?? null)
        .lean<{ _id: Types.ObjectId }[]>();
    return rows.map((row) => row._id);
};
