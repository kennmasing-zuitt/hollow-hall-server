import type { ClientSession, Types } from 'mongoose';
import { HoldModel } from '../hold.model.js';
import type { HoldRecord, OrderLineRecord } from '../hold.types.js';

export interface HoldItemsChange {
    items: OrderLineRecord[];
    qty: number;
    totalCentavos: number;
    // Only ever earlier than the stored deadline (the service cuts it at the cap, EBS-105)
    expiresAt?: Date;
}

// Changes the tickets of a hold, only while it is the owner's, `active` and before its deadline.
// One conditional write, so a hold that ended a moment ago is never changed. `expiresAt` is
// never raised (the caller passes the same or an earlier one) and `holdMinutes` is never touched:
// changing the tickets does not give more time. Returns the hold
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
