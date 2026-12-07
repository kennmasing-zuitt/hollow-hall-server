import { convertHold } from './convertHold.js';
import { eventTotals } from './eventTotals.js';
import { recordLatePayment } from './recordLatePayment.js';
import { setConfirmationEmail } from './setConfirmationEmail.js';

export type { EventTotals } from './eventTotals.js';
export type { ConvertHoldInput, PaymentSummary } from './convertHold.js';
export type { LatePaymentInput } from './recordLatePayment.js';

// No routes yet: EBS-64 (reads) and EBS-65 (cancel) add them. The payments module (EBS-63) calls
// `convertHold` or `recordLatePayment`, then `setConfirmationEmail` after the e-mail was tried.
// All three run inside the caller's transaction; `eventTotals` is a plain read.
export const bookingsService = {
    convertHold,
    eventTotals,
    recordLatePayment,
    setConfirmationEmail,
};
