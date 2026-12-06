import type { ClientSession } from 'mongoose';
import { EventModel } from '../event.model.js';

// Draft -> on_sale, only if the event is still a draft and the one the caller checked (same
// `updatedAt`). Returns false when nothing matched.
export const publish = async (
    id: string,
    seenUpdatedAt: Date | undefined,
    session?: ClientSession,
): Promise<boolean> => {
    const result = await EventModel.updateOne(
        { _id: id, status: 'draft', ...(seenUpdatedAt ? { updatedAt: seenUpdatedAt } : {}) },
        { $set: { status: 'on_sale' } },
        { session },
    );
    return result.matchedCount === 1;
};
