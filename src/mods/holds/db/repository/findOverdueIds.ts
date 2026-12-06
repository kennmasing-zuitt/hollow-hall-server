import type { ClientSession, Types } from 'mongoose';
import { HoldModel } from '../hold.model.js';

// The ids of active holds whose deadline has passed, oldest deadline first, at most `limit`.
// Served by the `status_1_expiresAt_1` index. Only ids are read: the expiry scan needs no
// purchaser data. Each hold is then ended by its own conditional write (endHold), so a hold that
// ended after this read is simply skipped. `exclude` keeps holds that already failed in this run
// out of the next batch (they are tried again at the next tick).
export const findOverdueIds = async (
    now: Date,
    limit: number,
    exclude: Types.ObjectId[] = [],
    session?: ClientSession,
): Promise<Types.ObjectId[]> => {
    const filter = {
        status: 'active' as const,
        expiresAt: { $lte: now },
        ...(exclude.length ? { _id: { $nin: exclude } } : {}),
    };
    const rows = await HoldModel.find(filter, { _id: 1 })
        .sort({ expiresAt: 1 })
        .limit(limit)
        .session(session ?? null)
        .lean<{ _id: Types.ObjectId }[]>();
    return rows.map((row) => row._id);
};
