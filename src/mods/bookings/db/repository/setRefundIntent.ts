import type { ClientSession } from 'mongoose';
import { BookingModel } from '../booking.model.js';
import type { RefundRecord } from '../booking.types.js';

// Records the refund of a booking, once: the write matches only a booking that has no refund
// yet, so two callers racing to start it cannot make two. Returns false when one exists already.
export const setRefundIntent = async (
    ref: string,
    refund: RefundRecord,
    session?: ClientSession,
): Promise<boolean> => {
    const result = await BookingModel.updateOne(
        { ref, refund: { $exists: false } },
        { $set: { refund } },
        { session },
    );
    return result.modifiedCount === 1;
};
