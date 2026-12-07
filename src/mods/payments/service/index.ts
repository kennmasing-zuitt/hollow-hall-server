import { getPayment } from './getPayment.js';
import { getPaymentOptions } from './getPaymentOptions.js';
import { reconcilePayments } from './reconcile.js';
import { settleFromProvider } from './settlePayment.js';
import { startPayment } from './startPayment.js';

export { registerPaymentLease } from './paymentLease.js';
export { startPaymentReconcileTimer } from './reconcileTimer.js';
export type { PaymentReconcileTimer } from './reconcileTimer.js';
export { waitForConfirmations } from './trackConfirmation.js';
export type { ReconcileResult } from './reconcile.js';
export type { PaymentOptions } from './getPaymentOptions.js';
export type { StartedPayment, StartPaymentInput } from './startPayment.js';

// The routes call getPaymentOptions, startPayment and getPayment. `settleFromProvider` is the only
// way a payment is settled and `reconcilePayments` is the scan the timer runs.
export const paymentsService = {
    getPayment,
    getPaymentOptions,
    reconcilePayments,
    settleFromProvider,
    startPayment,
};
