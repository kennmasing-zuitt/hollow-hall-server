import { logger } from '../../../core/logger.js';
import { bookingsService } from '../../bookings/service/index.js';
import type { RefundListRecord } from '../../bookings/db/booking.types.js';
import { paymentsService } from '../../payments/service/index.js';
import { RefundNotFoundError, RefundRetryConflictError } from './errors.js';
import { exceedsCaptured, refundKey } from './refundKey.js';
import { trackRefundSend } from './trackRefund.js';

// POST /admin/refunds/:ref/retry. Only a `failed` refund is retried, with the SAME amount (nothing
// from the request is read) and never above what the payment took. The retry is durable before
// anything else happens: one conditional write moves the refund `failed` -> `pending`, counts the
// attempt and stores the new attempt's key. Of any number of callers, one wins; the others, and a
// replay after the refund settled, get 409 `not_failed` and send nothing. The provider is then
// called in the background (outside any transaction, and not while the admin waits); the timer
// finishes it if this process stops first. The answer is the refund as the write left it.
export async function retryRefund(ref: string): Promise<RefundListRecord> {
    const booking = await bookingsService.findBooking(ref);
    if (!booking?.refund) throw new RefundNotFoundError();
    const { refund } = booking;
    if (refund.status !== 'failed') throw new RefundRetryConflictError('not_failed');

    const captured = await paymentsService.capturedAmount(String(refund.paymentId));
    if (exceedsCaptured(refund.amountCentavos, captured)) {
        throw new RefundRetryConflictError('over_paid');
    }

    const won = await bookingsService.claimRefundAttempt(ref, {
        status: 'failed',
        attempts: refund.attempts,
        idempotencyKey: refundKey(booking.payment.ref, refund.attempts + 1),
    });
    if (!won) throw new RefundRetryConflictError('not_failed');

    const now = await bookingsService.findBooking(ref);
    if (!now?.refund) throw new RefundNotFoundError();
    logger.info('Refund retry started', { ref, attempts: now.refund.attempts });
    trackRefundSend(ref);
    return {
        ref: now.ref,
        name: now.name,
        totalCentavos: now.totalCentavos,
        event: { id: now.event.id, title: now.event.title },
        refund: now.refund,
    };
}
