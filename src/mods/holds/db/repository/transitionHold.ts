import type { ClientSession, Types } from 'mongoose';
import { allowedFrom } from '../../../../shared/lifecycle/transitions.js';
import { HoldModel } from '../hold.model.js';
import type { HoldRecord, HoldStatus } from '../hold.types.js';

// The one way a hold changes status: a conditional write that matches only while the hold is in
// a status the table allows to move to `to`. Two competing writers cannot both win. Returns the
// hold as it is now, or null when nothing matched (another writer got there first). `endedAt`
// is set for expired and released, never for paid.
export const transitionHold = async (
    id: Types.ObjectId | string,
    to: Exclude<HoldStatus, 'active'>,
    session: ClientSession,
    now: Date = new Date(),
): Promise<HoldRecord | null> => {
    return HoldModel.findOneAndUpdate(
        { _id: id, status: { $in: allowedFrom('hold', to) as HoldStatus[] } },
        { $set: { status: to, ...(to === 'paid' ? {} : { endedAt: now }) } },
        { returnDocument: 'after', session },
    ).lean<HoldRecord>();
};
