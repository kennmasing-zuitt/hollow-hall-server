import { convertHold } from './convertHold.js';
import { eventTotals } from './eventTotals.js';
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
export { DATE_FILTERS } from './dateRange.js';
export type { DateFilter } from './dateRange.js';
export { ADMIN_BOOKINGS_PAGE_SIZE, EXPORT_MAX_BOOKINGS } from './reads.js';
export type { AdminBookingsPage, AdminFilterInput, BookingExport, BookingsPage } from './reads.js';
export type { EventTotals } from './eventTotals.js';
export type { ConvertHoldInput, PaymentSummary } from './convertHold.js';
export type { LatePaymentInput } from './recordLatePayment.js';
export type {
    RefundClaim,
    ListRefundsFilter,
    RefundCounts,
    RefundScanCursor,
} from '../db/repository/index.js';

// The read functions (EBS-64) serve the booking routes; EBS-66 (cancel) adds the write. The refund
// functions are for the refunds module (EBS-65). The payments module (EBS-63) calls
// `convertHold` or `recordLatePayment`, then `setConfirmationEmail` after the e-mail was tried.
// All three run inside the caller's transaction; `eventTotals` is a plain read.
export const bookingsService = {
    claimRefundAttempt: refunds.claimRefundAttempt,
    convertHold,
    countRefunds: refunds.countRefunds,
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
