import { advanceRefund } from './advanceRefund.js';
import { listAdminRefunds } from './listAdminRefunds.js';
import { reconcileRefunds } from './reconcileRefunds.js';
import { retryRefund } from './retryRefund.js';
import { startRefund } from './startRefund.js';
import { trackRefundSend, trackRefundSends } from './trackRefund.js';

export { startRefundTimer } from './refundTimer.js';
export type { RefundTimer } from './refundTimer.js';
export { waitForRefundSends } from './trackRefund.js';
export { RefundNotFoundError, RefundRetryConflictError } from './errors.js';
export type { AdminRefundsPage } from './listAdminRefunds.js';
export type { RefundReconcileResult } from './reconcileRefunds.js';
export type { RefundStep } from './advanceRefund.js';
export type { StartedRefund, StartRefundInput } from './startRefund.js';

// `startRefund` is the internal start for the cancel flows (EBS-66, EBS-67): an intent only, no
// provider call; `trackSend` begins the provider step after the caller committed (`trackSendMany` for a batch). The routes call
// listAdminRefunds and retryRefund. `advance` is the one step that talks to the provider and
// `reconcile` is the scan the timer runs.
export const refundsService = {
    advance: advanceRefund,
    listAdminRefunds,
    reconcile: reconcileRefunds,
    retryRefund,
    startRefund,
    trackSend: trackRefundSend,
    trackSendMany: trackRefundSends,
};
