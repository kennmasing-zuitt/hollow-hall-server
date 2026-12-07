import { logger } from '../../../core/logger.js';
import { safeError } from '../../../core/logging/safeError.js';
import { NotFoundError } from '../../../shared/errors/AppError.js';
import type { PaymentRecord } from '../db/payment.types.js';
import { paymentsRepository } from '../db/repository/index.js';
import { selectProvider } from '../provider/selectProvider.js';
import { settleFromProvider } from './settlePayment.js';

// A client that polls GET /payments/:id asks the provider at most once per this long per payment
let pollIntervalMs = 5_000;
const lastPoll = new Map<string, number>();

// For tests
export function setPollInterval(ms: number): void {
    pollIntervalMs = ms;
    lastPoll.clear();
}

// GET /payments/:id: the owner's payment. While it is `processing` this asks the provider (at most
// once per 5 seconds per payment) and settles it from that verified read, so a client that polls
// is enough and no webhook is needed. A provider that does not answer leaves the payment as it is.
// Someone else's payment, or none, is 404.
export async function getPayment(
    userId: string,
    paymentId: string,
    now: Date = new Date(),
): Promise<PaymentRecord> {
    const payment = await paymentsRepository.findOwned(paymentId, userId);
    if (!payment) throw new NotFoundError('Payment not found.');
    if (payment.status !== 'processing' || !payment.providerPaymentId) return payment;

    const provider = selectProvider();
    const key = String(payment._id);
    const last = lastPoll.get(key);
    if (!provider || (last !== undefined && now.getTime() - last < pollIntervalMs)) return payment;
    lastPoll.set(key, now.getTime());

    try {
        const observed = await provider.retrieve(payment.providerPaymentId);
        const { payment: settled } = await settleFromProvider(key, observed, now);
        if (settled.status !== 'processing') lastPoll.delete(key);
        return (await paymentsRepository.findOwned(paymentId, userId)) ?? settled;
    } catch (err) {
        logger.warn('Payment status check did not complete', {
            paymentId: key,
            error: safeError(err),
        });
        return payment;
    }
}
