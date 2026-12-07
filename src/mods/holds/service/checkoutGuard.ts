import type { HoldRecord } from '../db/hold.types.js';
import { HoldEndedError } from './errors.js';

// A hold can be changed or paid for only while it is active and before `expiresAt` (statechart
// rule 6): an overdue hold that the timer has not ended yet is already over. 410 otherwise.
// Payment start also writes the hold in its transaction (holdsRepository.touchActive): a read
// alone allows write skew with the expiry scan under snapshot isolation.
export function assertCheckoutOpen(
    hold: Pick<HoldRecord, 'status' | 'expiresAt'>,
    now: Date = new Date(),
): void {
    if (hold.status !== 'active' || hold.expiresAt.getTime() <= now.getTime()) {
        throw new HoldEndedError();
    }
}
