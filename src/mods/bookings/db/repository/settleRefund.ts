import type { ClientSession } from 'mongoose';
import { allowedFrom } from '../../../../shared/lifecycle/transitions.js';
import { BookingModel } from '../booking.model.js';
import type { RefundStatus } from '../booking.types.js';

// pending -> refunded | failed, from a provider answer about THIS attempt: the write matches only
// a refund that is still in a status the table allows to move there AND still has this attempt's
// key. A repeat of the same answer, and an answer about an older attempt, match nothing. The
// provider id is kept for the audit trail. Returns false when nothing matched.
export const settleRefund = async (
    ref: string,
    idempotencyKey: string,
    to: 'refunded' | 'failed',
    providerRefundId?: string,
    now: Date = new Date(),
    session?: ClientSession,
): Promise<boolean> => {
    const result = await BookingModel.updateOne(
        {
            ref,
            'refund.status': { $in: allowedFrom('refund', to) as RefundStatus[] },
            'refund.idempotencyKey': idempotencyKey,
        },
        {
            $set: {
                'refund.status': to,
                'refund.updatedAt': now,
                ...(providerRefundId ? { 'refund.providerRefundId': providerRefundId } : {}),
            },
        },
        { session },
    );
    return result.modifiedCount === 1;
};
