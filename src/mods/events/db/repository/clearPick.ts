import type { ClientSession } from 'mongoose';
import { EventModel } from '../event.model.js';

// Takes the pick away from every event but `exceptId`. Run in the same transaction as the write
// that sets the new pick, so there is never a moment with two (the unique partial index is the
// backstop). Returns how many events lost the pick.
export const clearPick = async (exceptId: string, session?: ClientSession): Promise<number> => {
    const result = await EventModel.updateMany(
        { pick: true, _id: { $ne: exceptId } },
        { $set: { pick: false } },
        { session },
    );
    return result.modifiedCount;
};
