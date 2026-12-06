import { endHold } from './endHold.js';
import { markPaid } from './markPaid.js';

export { HoldNotActiveError } from './errors.js';

// No routes yet: EBS-61 adds them. The functions run inside the caller's transaction.
export const holdsService = {
    endHold,
    markPaid,
};
