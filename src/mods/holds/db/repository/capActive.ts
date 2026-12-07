import type { ClientSession, Types } from 'mongoose';
import { HoldModel } from '../hold.model.js';

// Lowers `expiresAt` to `cap` for the active holds of one event that last longer than the cap, and
// only those; with `tierId`, only holds that have a line of that tier. The filter carries the
// condition, so a deadline is never raised and a hold that ended meanwhile is not touched. Status
// is not changed: a hold past its new deadline ends through the normal expiry scan, which gives
// the stock back once (and keeps the payment lease, 3A). Returns how many holds were lowered.
export const capActive = async (
    eventId: Types.ObjectId | string,
    cap: Date,
    session: ClientSession,
    tierId?: string,
): Promise<number> => {
    const result = await HoldModel.updateMany(
        {
            eventId,
            status: 'active',
            expiresAt: { $gt: cap },
            ...(tierId === undefined ? {} : { 'items.tierId': tierId }),
        },
        { $set: { expiresAt: cap } },
        { session },
    );
    return result.modifiedCount;
};
