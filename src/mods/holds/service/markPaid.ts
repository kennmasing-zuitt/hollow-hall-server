import type { Types } from 'mongoose';
import type { Session } from '../../../core/db/withTransaction.js';
import type { HoldRecord } from '../db/hold.types.js';
import { holdsRepository } from '../db/repository/index.js';
import { HoldNotActiveError } from './errors.js';

// active -> paid, in the caller's transaction (booking conversion, rule 3). A hold that is not
// active (expired, released, or already paid) throws, so no booking is made from it and the
// caller records a late payment as a refund intent instead (rule 4, EBS-63). The deadline is
// not checked here: a payment that started before `expiresAt` may finish within the lease.
export async function markPaid(
    holdId: Types.ObjectId | string,
    session: Session,
): Promise<HoldRecord> {
    const hold = await holdsRepository.transitionHold(holdId, 'paid', session);
    if (!hold) throw new HoldNotActiveError();
    return hold;
}
