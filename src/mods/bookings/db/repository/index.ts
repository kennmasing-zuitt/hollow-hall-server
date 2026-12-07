import { cancelConfirmed } from './cancelConfirmed.js';
import { claimRefundAttempt } from './claimRefundAttempt.js';
import { eventRefundTotals } from './eventRefundTotals.js';
import { eventTotals } from './eventTotals.js';
import { findConfirmedRefsByEvent } from './findConfirmedRefsByEvent.js';
import { findByRef, findOwnedByRefWithSecret } from './findBooking.js';
import { insertBooking } from './insertBooking.js';
import {
    cursorAdmin,
    countAdmin,
    countAllBookings,
    distinctEvents,
    listAdmin,
} from './listAdmin.js';
import { countOwned, listOwned } from './listOwned.js';
import { countRefunds, findPendingRefunds, listRefunds } from './listRefunds.js';
import { setConfirmationEmail } from './setConfirmationEmail.js';
import { setRefundIntent } from './setRefundIntent.js';
import { setRefundProviderId } from './setRefundProviderId.js';
import { settleRefund } from './settleRefund.js';

export type { EventRefundTotalsRow } from './eventRefundTotals.js';
export type { EventTotalsRow } from './eventTotals.js';
export type { NewBooking } from './insertBooking.js';
export type { AdminBookingFilter } from './listAdmin.js';
export type { OwnedPage } from './listOwned.js';
export type { RefundClaim } from './claimRefundAttempt.js';
export type {
    ListRefundsFilter,
    PendingRefundRow,
    RefundCounts,
    RefundScanCursor,
} from './listRefunds.js';

export const bookingsRepository = {
    cancelConfirmed,
    claimRefundAttempt,
    countAdmin,
    countAllBookings,
    countOwned,
    countRefunds,
    cursorAdmin,
    distinctEvents,
    eventRefundTotals,
    eventTotals,
    findConfirmedRefsByEvent,
    findPendingRefunds,
    findByRef,
    findOwnedByRefWithSecret,
    insertBooking,
    listAdmin,
    listOwned,
    listRefunds,
    setConfirmationEmail,
    setRefundIntent,
    setRefundProviderId,
    settleRefund,
};
