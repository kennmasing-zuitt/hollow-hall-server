import { logger } from '../../../core/logger.js';
import { safeError } from '../../../core/logging/safeError.js';
import { bookingsService, type RefundScanCursor } from '../../bookings/service/index.js';
import { advanceRefund } from './advanceRefund.js';

export interface RefundReconcileOptions {
    now?: Date;
    // Only refunds nobody touched for this long are taken (a retry that was just made sends first)
    staleAfterMs?: number;
    // Page size of the scan; a run walks every stale pending refund, page by page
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

// The server-side half of "no webhook" for refunds (and the restart recovery): every run walks
// all the refunds that are still `pending` and stale, oldest first, page by page, and moves each with advanceRefund. A refund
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
    // `before` stays the same for the whole run: a refund this run touches gets a new updatedAt and
    // drops out of the scan. A refund that stays `pending` is seen once, and the cursor moves past it,
    // so it never hides a newer intent that was never sent.
    const before = new Date(now.getTime() - staleAfterMs);
    let after: RefundScanCursor | undefined;
    for (;;) {
        const page = await bookingsService.findPendingRefunds(before, batchSize, after);
        result.scanned += page.length;
        for (const { ref } of page) {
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
        if (page.length < batchSize) break;
        after = page[page.length - 1]?.cursor;
    }
    return result;
}
