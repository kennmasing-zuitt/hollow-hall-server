import { logger } from '../../../core/logger.js';
import { safeError } from '../../../core/logging/safeError.js';
import { bookingsService } from '../../bookings/service/index.js';
import { advanceRefund } from './advanceRefund.js';

export interface RefundReconcileOptions {
    now?: Date;
    // Only refunds nobody touched for this long are taken (a retry that was just made sends first)
    staleAfterMs?: number;
    batchSize?: number;
}

export interface RefundReconcileResult {
    scanned: number;
    // Moved out of `pending` by this run
    settled: number;
    // Still `pending` after the provider's answer (or none)
    waiting: number;
    failed: number;
}

// The server-side half of "no webhook" for refunds (and the restart recovery): every run takes
// the refunds that are still `pending`, oldest first, and moves each with advanceRefund. A refund
// with a provider id is read back; one without is sent again with its saved key (the provider
// answers a repeat of the key with the same refund, so a lost answer is never a second refund).
// This includes the late-payment intents of EBS-63 that were never sent. A `failed` refund is left
// alone until an admin retries it. One refund's failure is logged by reference, name and code only
// and never stops the others.
export async function reconcileRefunds(
    options: RefundReconcileOptions = {},
): Promise<RefundReconcileResult> {
    const { now = new Date(), staleAfterMs = 20_000, batchSize = 100 } = options;
    const result: RefundReconcileResult = { scanned: 0, settled: 0, waiting: 0, failed: 0 };
    const pending = await bookingsService.findPendingRefunds(
        new Date(now.getTime() - staleAfterMs),
        batchSize,
    );
    result.scanned = pending.length;
    for (const { ref } of pending) {
        try {
            const step = await advanceRefund(ref, now);
            if (step === 'settled') result.settled += 1;
            else result.waiting += 1;
        } catch (err) {
            result.failed += 1;
            logger.error('Refund reconcile failed for one refund', {
                ref,
                error: safeError(err),
            });
        }
    }
    return result;
}
