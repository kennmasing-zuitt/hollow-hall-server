import type { ClientSession } from 'mongoose';
import { EventModel } from '../event.model.js';

// Any status but cancelled -> cancelled, and the pick is cleared in the same write. The filter
// matches only an event that is not cancelled yet, so a repeat and any number of racing callers
// change it once. Returns false when nothing matched. The write touches the event document, which
// is what makes a hold, a stock change or a payment settle that raced it retry (and then see the
// cancelled status).
export const markCancelled = async (id: string, session?: ClientSession): Promise<boolean> => {
    const result = await EventModel.updateOne(
        { _id: id, status: { $ne: 'cancelled' } },
        { $set: { status: 'cancelled', pick: false } },
        { session },
    );
    return result.modifiedCount === 1;
};
