import type { ClientSession, Types } from 'mongoose';
import { HoldModel } from '../hold.model.js';

// A write that matches only an active hold before its deadline. Payment start runs it in the
// transaction that saves the attempt, so a hold that ended meanwhile fails the match (nothing is
// kept), and a competing end (expiry scan, DELETE) that commits first makes this transaction hit a
// write conflict and run again, where it then finds the hold ended. A read alone is not enough:
// under snapshot isolation two transactions that only read each other's rows both commit (write
// skew), and an update that sets a field to the value it already has writes nothing and conflicts
// with nothing. So the hold is really written, in two steps that cancel out (`holdMinutes` + 1,
// then - 1): the stored hold is the same after the commit, and the write conflict is real.
export const touchActive = async (
    id: Types.ObjectId | string,
    session: ClientSession,
    now: Date = new Date(),
): Promise<boolean> => {
    const touched = await HoldModel.updateOne(
        { _id: id, status: 'active', expiresAt: { $gt: now } },
        { $inc: { holdMinutes: 1 } },
        { session },
    );
    if (touched.matchedCount !== 1) return false;
    await HoldModel.updateOne({ _id: id }, { $inc: { holdMinutes: -1 } }, { session });
    return true;
};
