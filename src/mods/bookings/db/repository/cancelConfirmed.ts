import type { ClientSession, Types } from 'mongoose';
import { BookingModel } from '../booking.model.js';

// confirmed -> cancelled, once: the write matches only a booking that is still `confirmed` (and,
// when `userId` is given, owned by that user), so a repeat and any number of racing callers change
// it once. Returns false when nothing matched. The caller runs it in the cancel transaction.
export const cancelConfirmed = async (
    ref: string,
    userId: Types.ObjectId | string | null,
    now: Date,
    session?: ClientSession,
): Promise<boolean> => {
    const result = await BookingModel.updateOne(
        { ref, status: 'confirmed', ...(userId ? { userId } : {}) },
        { $set: { status: 'cancelled', cancelledAt: now } },
        { session },
    );
    return result.modifiedCount === 1;
};
