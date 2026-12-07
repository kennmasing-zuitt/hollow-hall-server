import { claimRefundAttempt } from './claimRefundAttempt.js';
import { eventTotals } from './eventTotals.js';
import { findByRef, findOwnedByRefWithSecret } from './findBooking.js';
import { insertBooking } from './insertBooking.js';
import { listOwned } from './listOwned.js';
import { countRefunds, findPendingRefunds, listRefunds } from './listRefunds.js';
import { setConfirmationEmail } from './setConfirmationEmail.js';
import { setRefundIntent } from './setRefundIntent.js';
import { setRefundProviderId } from './setRefundProviderId.js';
import { settleRefund } from './settleRefund.js';

export type { EventTotalsRow } from './eventTotals.js';
export type { NewBooking } from './insertBooking.js';
export type { OwnedPage } from './listOwned.js';
export type { RefundClaim } from './claimRefundAttempt.js';
export type {
    ListRefundsFilter,
    PendingRefundRow,
    RefundCounts,
    RefundScanCursor,
} from './listRefunds.js';

export const bookingsRepository = {
    claimRefundAttempt,
    countRefunds,
    eventTotals,
    findPendingRefunds,
    findByRef,
    findOwnedByRefWithSecret,
    insertBooking,
    listOwned,
    listRefunds,
    setConfirmationEmail,
    setRefundIntent,
    setRefundProviderId,
    settleRefund,
};
