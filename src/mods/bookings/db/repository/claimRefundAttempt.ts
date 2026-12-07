import type { ClientSession } from 'mongoose';
import { BookingModel } from '../booking.model.js';
import type { RefundStatus } from '../booking.types.js';

export interface RefundClaim {
    // The refund must be in this status and have made this many attempts
    status: RefundStatus;
    attempts: number;
    // The key of the new attempt: written in the same write that counts it
    idempotencyKey: string;
    now?: Date;
}

// Starts the next attempt of the refund as ONE conditional write: it matches only while the
// refund still has the status and attempt count the caller read, then it counts the attempt,
// stores that attempt's key and moves the refund to `pending` (a failed refund comes back to
// `pending`; a late-payment intent that never ran moves from attempt 0 to 1). The provider id of
// an older attempt is dropped. Of any number of callers with the same view, one wins. Returns
// false for all the others. The booking's own status is never touched.
export const claimRefundAttempt = async (
    ref: string,
    claim: RefundClaim,
    session?: ClientSession,
): Promise<boolean> => {
    const { status, attempts, idempotencyKey, now = new Date() } = claim;
    const result = await BookingModel.updateOne(
        { ref, 'refund.status': status, 'refund.attempts': attempts },
        {
            $set: {
                'refund.status': 'pending',
                'refund.attempts': attempts + 1,
                'refund.idempotencyKey': idempotencyKey,
                'refund.updatedAt': now,
            },
            $unset: { 'refund.providerRefundId': '' },
        },
        { session },
    );
    return result.modifiedCount === 1;
};
