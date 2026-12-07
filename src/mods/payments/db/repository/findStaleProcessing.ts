import type { PaymentRecord } from '../payment.types.js';
import { PaymentModel } from '../payment.model.js';

// Attempts still `processing` that nothing has touched since `olderThan`, oldest first (index
// `status_1_updatedAt_1`). The reconcile scan asks the provider about each one.
export const findStaleProcessing = (
    olderThan: Date,
    limit: number,
    skipIds: readonly unknown[] = [],
): Promise<PaymentRecord[]> =>
    PaymentModel.find({
        status: 'processing',
        updatedAt: { $lt: olderThan },
        _id: { $nin: skipIds },
    })
        .sort({ updatedAt: 1 })
        .limit(limit)
        .lean<PaymentRecord[]>();
