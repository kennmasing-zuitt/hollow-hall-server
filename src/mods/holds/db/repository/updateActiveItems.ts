import type { ClientSession, Types } from 'mongoose';
import { HoldModel } from '../hold.model.js';
import type { HoldRecord, OrderLineRecord } from '../hold.types.js';

export interface HoldItemsChange {
    items: OrderLineRecord[];
    qty: number;
    totalCentavos: number;
}

// Changes the tickets of a hold, only while it is the owner's, `active` and before its deadline.
// One conditional write, so a hold that ended a moment ago is never changed. `expiresAt` and
// `holdMinutes` are never touched: changing the tickets does not give more time. Returns the hold
// as it is now, or null when nothing matched (the caller answers 410).
export const updateActiveItems = async (
    id: Types.ObjectId | string,
    userId: Types.ObjectId | string,
    change: HoldItemsChange,
    session: ClientSession,
    now: Date = new Date(),
): Promise<HoldRecord | null> => {
    return HoldModel.findOneAndUpdate(
        { _id: id, userId, status: 'active', expiresAt: { $gt: now } },
        { $set: change },
        { returnDocument: 'after', session },
    ).lean<HoldRecord>();
};
