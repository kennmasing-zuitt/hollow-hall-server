import type { ClientSession } from 'mongoose';
import { paymentsRepository } from '../db/repository/index.js';
import {
    ProviderRejectedError,
    ProviderUnavailableError,
    type ProviderRefund,
} from '../provider/provider.types.js';
import { selectProvider } from '../provider/selectProvider.js';

// What the refunds module (EBS-65) may ask of payments. The provider itself stays private to this
// module. None of these calls opens a MongoDB transaction, and `sendProviderRefund` and
// `readProviderRefund` must never be called inside one.

// How much money of this payment is in our hands, in centavos:
//   a succeeded payment -> the amount we asked for and the provider confirmed
//   a payment that did not succeed -> 0 (nothing was taken: statechart rule 5, no refund)
//   a payment settled as `amount_mismatch` -> null: the provider took an amount that differs from
//     ours and only the provider knows it, so the caller trusts the refund amount that was saved
//     from that verified read and the provider refuses a refund above what it took.
export async function capturedAmount(
    paymentId: string,
    session?: ClientSession,
): Promise<number | null> {
    const payment = await paymentsRepository.findById(paymentId, session);
    if (!payment) return 0;
    if (payment.status === 'succeeded') return payment.amountCentavos;
    if (payment.status === 'failed' && payment.failureCode === 'amount_mismatch') return null;
    return 0;
}

// Sends one refund. The same key is the same refund at the provider (a repeat never refunds
// twice). Throws ProviderRejectedError (refused for good) or ProviderUnavailableError (outcome
// unknown, the caller keeps the refund pending).
export async function sendProviderRefund(input: {
    paymentId: string;
    amountCentavos: number;
    key: string;
}): Promise<ProviderRefund> {
    const payment = await paymentsRepository.findById(input.paymentId);
    if (!payment?.providerPaymentId) throw new ProviderRejectedError('refund_refused');
    const provider = selectProvider();
    if (!provider) throw new ProviderUnavailableError();
    return provider.refund({
        providerPaymentId: payment.providerPaymentId,
        amountCentavos: input.amountCentavos,
        idempotencyKey: input.key,
    });
}

export async function readProviderRefund(providerRefundId: string): Promise<ProviderRefund> {
    const provider = selectProvider();
    if (!provider) throw new ProviderUnavailableError();
    return provider.retrieveRefund(providerRefundId);
}
