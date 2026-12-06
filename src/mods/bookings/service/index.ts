import { convertHold } from './convertHold.js';
import { setConfirmationEmail } from './setConfirmationEmail.js';

export type { ConvertHoldInput, PaymentSummary } from './convertHold.js';

// No routes yet: EBS-63 (payment), EBS-64 (reads) and EBS-65 (cancel) add them. The functions
// run inside the caller's transaction.
export const bookingsService = {
    convertHold,
    setConfirmationEmail,
};
