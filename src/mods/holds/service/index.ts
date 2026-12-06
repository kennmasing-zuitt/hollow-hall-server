import { assertCheckoutOpen } from './checkoutGuard.js';
import { createHold } from './createHold.js';
import { endHold } from './endHold.js';
import { expireOverdue } from './expireOverdue.js';
import { getHold } from './getHold.js';
import { markPaid } from './markPaid.js';
import { releaseHold } from './releaseHold.js';
import { updateHold } from './updateHold.js';

export { startHoldExpiryTimer } from './expiryTimer.js';
export type { HoldExpiryTimer } from './expiryTimer.js';
export type { ExpireResult } from './expireOverdue.js';
export type { CreateHoldInput, CreatedHold } from './createHold.js';
export { HoldNotActiveError } from './errors.js';
export type { HoldResult } from './holdResult.js';
export type { LineInput } from './normalizeLines.js';

// The routes call createHold, getHold, updateHold and releaseHold. endHold and markPaid run
// inside the caller's transaction (booking conversion, EBS-63). expireOverdue is the scan that
// the expiry timer runs (EBS-62); assertCheckoutOpen is the deadline rule payment start uses
// (EBS-63).
export const holdsService = {
    assertCheckoutOpen,
    createHold,
    endHold,
    expireOverdue,
    getHold,
    markPaid,
    releaseHold,
    updateHold,
};
