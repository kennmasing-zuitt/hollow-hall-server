import { logger } from '../../../core/logger.js';
import { bookingsService } from '../../bookings/service/index.js';
import {
    paymentsService,
    ProviderRejectedError,
    ProviderUnavailableError,
    type ProviderRefund,
} from '../../payments/service/index.js';
import { exceedsCaptured, refundKey } from './refundKey.js';

// idle: nothing to do (no refund, or not pending). settled: this call moved the refund to
// `refunded` or `failed`. waiting: still `pending` (the provider has not finished, or did not answer).
export type RefundStep = 'idle' | 'settled' | 'waiting';

// Moves ONE pending refund as far as the provider's own answer allows. It is the only code that
// sends a refund to the provider or reads one back, and it opens no MongoDB transaction: the
// provider is never called inside one. Only a verified provider answer sets `refunded` or `failed`;
// time passing sets nothing.
//   1. An intent that never ran (attempts 0, a late payment) is claimed: attempt 1 and its key are
//      written together, in one conditional write.
//   2. Before every send the amount is checked against what the payment took (statechart rule 5
//      and AC2). A refund of money we do not hold, or above it, is never sent: it is `failed`
//      (code `nothing_taken` / `over_paid`, logged; the ERD has no reason field).
//   3. No provider id yet: send, with the key of this attempt. The provider answers a repeat of the
//      key with the same refund, so a lost answer (timeout) is safe to send again.
//      A provider id: read that refund back.
//   4. succeeded -> refunded, failed (or refused for good) -> failed, still pending -> keep the id.
//      A timeout writes nothing. The write names the attempt's key, so a repeat of an answer and
//      an answer about an older attempt match nothing.
export async function advanceRefund(ref: string, now: Date = new Date()): Promise<RefundStep> {
    let booking = await bookingsService.findBooking(ref);
    if (booking?.refund?.status !== 'pending') return 'idle';

    if (booking.refund.attempts === 0) {
        await bookingsService.claimRefundAttempt(ref, {
            status: 'pending',
            attempts: 0,
            idempotencyKey: refundKey(booking.payment.ref, 1),
            now,
        });
        booking = await bookingsService.findBooking(ref);
        if (booking?.refund?.status !== 'pending') return 'idle';
    }

    const { refund } = booking;
    const key = refund.idempotencyKey;
    if (!key) {
        logger.error('Refund has no attempt key', { ref });
        return 'waiting';
    }
    const paymentId = String(refund.paymentId);

    const captured = await paymentsService.capturedAmount(paymentId);
    if (exceedsCaptured(refund.amountCentavos, captured)) {
        const code = captured === 0 ? 'nothing_taken' : 'over_paid';
        logger.warn('Refund not sent', { ref, code });
        return (await bookingsService.settleRefund(ref, key, 'failed', undefined, now))
            ? 'settled'
            : 'idle';
    }

    // TODO(EBS-66): if the provider has forgotten this key after a lost answer, the repeat send is
    // refused because the payment is already fully refunded. That arrives as ProviderRejectedError
    // and the refund is marked `failed` although the money went back (safe for money: no second
    // refund; an admin retry keeps failing). EBS-66/67 should check the provider before a retry.
    let answer: ProviderRefund;
    try {
        answer = refund.providerRefundId
            ? await paymentsService.readProviderRefund(refund.providerRefundId)
            : await paymentsService.sendProviderRefund({
                  paymentId,
                  amountCentavos: refund.amountCentavos,
                  key,
              });
    } catch (err) {
        if (err instanceof ProviderRejectedError && !refund.providerRefundId) {
            logger.warn('Refund refused by the provider', { ref, code: err.failureCode });
            return (await bookingsService.settleRefund(ref, key, 'failed', undefined, now))
                ? 'settled'
                : 'idle';
        }
        // Unknown outcome (timeout, provider down, a failed read): stay pending, write nothing
        if (err instanceof ProviderUnavailableError || err instanceof ProviderRejectedError) {
            return 'waiting';
        }
        throw err;
    }

    if (answer.status === 'succeeded') {
        // A refund of another amount is not the refund we asked for: do not call it done
        if (answer.amountCentavos !== refund.amountCentavos) {
            logger.warn('Refund answer has another amount', { ref, code: 'amount_mismatch' });
            return 'waiting';
        }
        return (await bookingsService.settleRefund(ref, key, 'refunded', answer.id, now))
            ? 'settled'
            : 'idle';
    }
    if (answer.status === 'failed') {
        logger.warn('Refund failed at the provider', {
            ref,
            code: answer.failureCode ?? 'refund_failed',
        });
        return (await bookingsService.settleRefund(ref, key, 'failed', answer.id, now))
            ? 'settled'
            : 'idle';
    }
    if (answer.id && !refund.providerRefundId) {
        await bookingsService.setRefundProviderId(ref, key, answer.id, now);
    }
    return 'waiting';
}
