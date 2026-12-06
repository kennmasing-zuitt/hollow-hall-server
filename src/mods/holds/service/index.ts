import { createHold } from './createHold.js';
import { endHold } from './endHold.js';
import { getHold } from './getHold.js';
import { markPaid } from './markPaid.js';
import { releaseHold } from './releaseHold.js';
import { updateHold } from './updateHold.js';

export type { CreateHoldInput, CreatedHold } from './createHold.js';
export { HoldNotActiveError } from './errors.js';
export type { HoldResult } from './holdResult.js';
export type { LineInput } from './normalizeLines.js';

// The routes call createHold, getHold, updateHold and releaseHold. endHold and markPaid run
// inside the caller's transaction (the expiry timer, EBS-62; booking conversion, EBS-63).
export const holdsService = {
    createHold,
    endHold,
    getHold,
    markPaid,
    releaseHold,
    updateHold,
};
