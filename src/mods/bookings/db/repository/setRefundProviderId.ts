import type { ClientSession } from 'mongoose';
import { BookingModel } from '../booking.model.js';

// The provider accepted this attempt but has not finished it: keep its id, stay `pending`, so
// the next read asks the provider about that refund. Matches only a pending refund of this key.
export const setRefundProviderId = async (
    ref: string,
    idempotencyKey: string,
    providerRefundId: string,
    now: Date = new Date(),
    session?: ClientSession,
): Promise<boolean> => {
    const result = await BookingModel.updateOne(
        {
            ref,
            'refund.status': 'pending',
            'refund.idempotencyKey': idempotencyKey,
            'refund.providerRefundId': { $exists: false },
        },
        { $set: { 'refund.providerRefundId': providerRefundId, 'refund.updatedAt': now } },
        { session },
    );
    return result.modifiedCount === 1;
};
