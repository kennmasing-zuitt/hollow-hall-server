import { convertHold } from './convertHold.js';
import { eventTotals } from './eventTotals.js';
import { setConfirmationEmail } from './setConfirmationEmail.js';

export type { EventTotals } from './eventTotals.js';
export type { ConvertHoldInput, PaymentSummary } from './convertHold.js';

// No routes yet: EBS-63 (payment), EBS-64 (reads) and EBS-65 (cancel) add them. `convertHold` and
// `setConfirmationEmail` run inside the caller's transaction; `eventTotals` is a plain read.
export const bookingsService = {
    convertHold,
    eventTotals,
    setConfirmationEmail,
};
