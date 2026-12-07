import { capActiveHolds } from './capActiveHolds.js';
import { assertCheckoutOpen } from './checkoutGuard.js';
import { createHold } from './createHold.js';
import { endHold } from './endHold.js';
import { expireOverdue } from './expireOverdue.js';
import { getHold } from './getHold.js';
import { markPaid } from './markPaid.js';
import { findHoldById, findOwnedHold } from './findHoldById.js';
import { releaseEventHolds } from './releaseEventHolds.js';
import { releaseHold } from './releaseHold.js';
import { touchActive } from './touchActive.js';
import { updateHold } from './updateHold.js';

export { registerCapHook } from './registerCapHook.js';
export { startHoldExpiryTimer } from './expiryTimer.js';
export type { HoldExpiryTimer } from './expiryTimer.js';
export type { ReleaseEventHoldsOptions, ReleaseEventHoldsResult } from './releaseEventHolds.js';
export type { ExpireResult } from './expireOverdue.js';
export type { CreateHoldInput, CreatedHold } from './createHold.js';
export { HoldEndedError, HoldNotActiveError } from './errors.js';
export { LEASE_MS, setPaymentLeaseCheck } from './paymentLease.js';
export type { PaymentLeaseCheck } from './paymentLease.js';
export type { HoldResult } from './holdResult.js';
export type { LineInput } from './normalizeLines.js';

// The routes call createHold, getHold, updateHold and releaseHold. endHold and markPaid run
// inside the caller's transaction (booking conversion). expireOverdue is the scan that the
// expiry timer runs (EBS-62). The payments module (EBS-63) uses assertCheckoutOpen, touchActive
// (touchActive), findHoldById, findOwnedHold and registers the payment lease with
// setPaymentLeaseCheck. capActiveHolds lowers the deadlines when an admin moves the start or a
// sales close (EBS-105); the holds module registers it with the events module. releaseEventHolds ends the active holds of a cancelled event in bounded
// pages (EBS-67).
export const holdsService = {
    assertCheckoutOpen,
    capActiveHolds,
    createHold,
    endHold,
    expireOverdue,
    findHoldById,
    findOwnedHold,
    getHold,
    markPaid,
    releaseEventHolds,
    releaseHold,
    touchActive,
    updateHold,
};
