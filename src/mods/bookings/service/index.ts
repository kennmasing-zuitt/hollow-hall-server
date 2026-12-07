import { cancelBookingTx, cancelMine } from './cancelBooking.js';
import { cancelDeadlines } from './cancelDeadlines.js';
import { cancelEvent } from './cancelEvent.js';
import { convertHold } from './convertHold.js';
import { drainEventCancel } from './drainEventCancel.js';
import { eventRefundTotals, eventTotals } from './eventTotals.js';
import { recordLatePayment } from './recordLatePayment.js';
import * as reads from './reads.js';
import * as refunds from './refunds.js';
import { setConfirmationEmail } from './setConfirmationEmail.js';

export { REFUND_REASONS, REFUND_STATUSES } from '../db/booking.model.js';
export type {
    BookingRecord,
    RefundListRecord,
    RefundRecord,
    RefundStatus,
} from '../db/booking.types.js';
export { BookingCancelConflictError } from './errors.js';
export type { CancelBookingOptions, CancelledBooking } from './cancelBooking.js';
export type { CancelDeadlines } from './cancelDeadlines.js';
export { DATE_FILTERS } from './dateRange.js';
export type { DateFilter } from './dateRange.js';
export { ADMIN_BOOKINGS_PAGE_SIZE, EXPORT_MAX_BOOKINGS } from './reads.js';
export type { AdminBookingsPage, AdminFilterInput, BookingExport, BookingsPage } from './reads.js';
export type { EventRefundTotals, EventTotals } from './eventTotals.js';
export { resumeEventCancels, startEventCancelTimer } from './eventCancelTimer.js';
export type { EventCancelTimer } from './eventCancelTimer.js';
export type { CancelEventResult } from './cancelEvent.js';
export type { DrainOptions, DrainResult } from './drainEventCancel.js';
export type { ConvertHoldInput, PaymentSummary } from './convertHold.js';
export type { LatePaymentInput } from './recordLatePayment.js';
export type {
    RefundClaim,
    ListRefundsFilter,
    RefundCounts,
    RefundScanCursor,
} from '../db/repository/index.js';

// The read functions (EBS-64) serve the booking routes; `cancelMine` (EBS-66) is the buyer's cancel and
// `cancelBookingTx` its transition, which the event cancel (EBS-67, `cancelEvent` and the
// `drainEventCancel` work list) calls in its own transaction per booking. The refund
// functions are for the refunds module (EBS-65). The payments module (EBS-63) calls
// `convertHold` or `recordLatePayment`, then `setConfirmationEmail` after the e-mail was tried.
// All three run inside the caller's transaction; `eventTotals` is a plain read.
export const bookingsService = {
    cancelBookingTx,
    // For the booking views (EBS-105): the moment each booking can be cancelled until
    cancelDeadlines,
    cancelEvent,
    cancelMine,
    claimRefundAttempt: refunds.claimRefundAttempt,
    convertHold,
    countRefunds: refunds.countRefunds,
    drainEventCancel,
    eventRefundTotals,
    eventTotals,
    exportAdmin: reads.exportAdmin,
    findBooking: refunds.findBooking,
    findPendingRefunds: refunds.findPendingRefunds,
    getAdmin: reads.getAdmin,
    getMine: reads.getMine,
    listAdmin: reads.listAdmin,
    listMine: reads.listMine,
    listRefunds: refunds.listRefunds,
    recordLatePayment,
    setConfirmationEmail,
    setRefundIntent: refunds.setRefundIntent,
    setRefundProviderId: refunds.setRefundProviderId,
    settleRefund: refunds.settleRefund,
};
