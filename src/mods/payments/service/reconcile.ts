import { logger } from '../../../core/logger.js';
import { safeError } from '../../../core/logging/safeError.js';
import { holdsService, LEASE_MS } from '../../holds/service/index.js';
import type { PaymentRecord } from '../db/payment.types.js';
import { paymentsRepository } from '../db/repository/index.js';
import type { ProviderPayment } from '../provider/provider.types.js';
import { selectProvider } from '../provider/selectProvider.js';
import { failProcessing, settleFromProvider } from './settlePayment.js';

export interface ReconcileOptions {
    now?: Date;
    // Only attempts nobody touched for this long are read (the client's own polling comes first)
    staleAfterMs?: number;
    // An attempt without a provider id after this long never reached the provider
    noRefGraceMs?: number;
    batchSize?: number;
}

export interface ReconcileResult {
    scanned: number;
    // Moved out of `processing` by this run
    settled: number;
    // Still `processing` after the provider's answer (or none)
    waiting: number;
    failed: number;
}

// The server-side half of "no webhook": every tick asks the provider about the attempts that are
// still `processing` and settles them from the verified answer (settleFromProvider). It also ends
// what would never end by itself:
//   - an attempt that has no provider id after the grace time: the provider is asked by our
//     idempotency key; no answer means it never reached the provider, so it fails (`not_started`).
//     The id is saved before the provider can charge (onIntent), so no id means no charge;
//   - an attempt whose provider payment was never attached after the grace time: cancelled;
//   - an attempt whose hold ended more than 15 minutes ago (the payment lease ran out, so the hold
//     may end now): the provider is asked to cancel it. A success that still comes back is a late
//     payment: refund intent, never a booking (statechart rule 4).
// One attempt's failure is logged by id, name and code only and never stops the others.
export async function reconcilePayments(options: ReconcileOptions = {}): Promise<ReconcileResult> {
    const {
        now = new Date(),
        staleAfterMs = 20_000,
        noRefGraceMs = 120_000,
        batchSize = 100,
    } = options;
    const result: ReconcileResult = { scanned: 0, settled: 0, waiting: 0, failed: 0 };
    const provider = selectProvider();
    if (!provider) return result;

    const stale = await paymentsRepository.findStaleProcessing(
        new Date(now.getTime() - staleAfterMs),
        batchSize,
    );
    result.scanned = stale.length;
    for (const payment of stale) {
        try {
            const outcome = await reconcileOne(payment, now, noRefGraceMs);
            if (outcome === 'settled') result.settled += 1;
            else result.waiting += 1;
        } catch (err) {
            result.failed += 1;
            logger.error('Payment reconcile failed for one payment', {
                paymentId: String(payment._id),
                error: safeError(err),
            });
        }
    }
    return result;
}

async function reconcileOne(
    payment: PaymentRecord,
    now: Date,
    noRefGraceMs: number,
): Promise<'settled' | 'waiting'> {
    const provider = selectProvider();
    if (!provider) return 'waiting';
    const id = String(payment._id);

    let providerPaymentId = payment.providerPaymentId;
    if (!providerPaymentId) {
        if (now.getTime() - payment.createdAt.getTime() < noRefGraceMs) return 'waiting';
        const found = await provider.findByKey(payment.idempotencyKey);
        if (!found) return (await failProcessing(id, 'not_started', now)) ? 'settled' : 'waiting';
        await paymentsRepository.setProviderRef(payment._id, found.id);
        providerPaymentId = found.id;
    }

    let observed: ProviderPayment = await provider.retrieve(providerPaymentId);
    if (
        observed.status === 'processing' &&
        (await shouldCancel(payment, observed, now, noRefGraceMs))
    ) {
        observed = await provider.cancel(providerPaymentId);
    }
    if (observed.status === 'processing') return 'waiting';
    const { won } = await settleFromProvider(id, observed, now);
    return won ? 'settled' : 'waiting';
}

// Cancel what can no longer end well: the lease ran out, or the provider holds a payment that was
// never attached (the attach failed or never ran) and the grace time has passed. A cancelled
// payment cannot be attached later, so this cannot lose a charge; a payment that did succeed
// answers the cancel with its real status.
async function shouldCancel(
    payment: PaymentRecord,
    observed: ProviderPayment,
    now: Date,
    noRefGraceMs: number,
): Promise<boolean> {
    if (observed.unattached && now.getTime() - payment.createdAt.getTime() >= noRefGraceMs) {
        return true;
    }
    return leaseRanOut(payment, now);
}

// The hold of the attempt ended, and 15 minutes past its deadline have gone by
async function leaseRanOut(payment: PaymentRecord, now: Date): Promise<boolean> {
    const hold = await holdsService.findHoldById(payment.holdId);
    if (!hold) return true;
    return now.getTime() >= hold.expiresAt.getTime() + LEASE_MS;
}
