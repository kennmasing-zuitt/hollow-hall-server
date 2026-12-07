import { convertHold } from './convertHold.js';
import { eventTotals } from './eventTotals.js';
import { recordLatePayment } from './recordLatePayment.js';
import * as refunds from './refunds.js';
import { setConfirmationEmail } from './setConfirmationEmail.js';

export { REFUND_REASONS, REFUND_STATUSES } from '../db/booking.model.js';
export type {
    BookingRecord,
    RefundListRecord,
    RefundRecord,
    RefundStatus,
} from '../db/booking.types.js';
export type { EventTotals } from './eventTotals.js';
export type { ConvertHoldInput, PaymentSummary } from './convertHold.js';
export type { LatePaymentInput } from './recordLatePayment.js';
export type {
    RefundClaim,
    ListRefundsFilter,
    RefundCounts,
    RefundScanCursor,
} from '../db/repository/index.js';

// No booking routes yet: EBS-64 (reads) and EBS-66 (cancel) add them. The refund functions are for
// the refunds module (EBS-65). The payments module (EBS-63) calls
// `convertHold` or `recordLatePayment`, then `setConfirmationEmail` after the e-mail was tried.
// All three run inside the caller's transaction; `eventTotals` is a plain read.
export const bookingsService = {
    claimRefundAttempt: refunds.claimRefundAttempt,
    convertHold,
    countRefunds: refunds.countRefunds,
    eventTotals,
    findBooking: refunds.findBooking,
    findPendingRefunds: refunds.findPendingRefunds,
    listRefunds: refunds.listRefunds,
    recordLatePayment,
    setConfirmationEmail,
    setRefundIntent: refunds.setRefundIntent,
    setRefundProviderId: refunds.setRefundProviderId,
    settleRefund: refunds.settleRefund,
};
