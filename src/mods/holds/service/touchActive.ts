import type { Types } from 'mongoose';
import type { Session } from '../../../core/db/withTransaction.js';
import { holdsRepository } from '../db/repository/index.js';
import { HoldEndedError } from './errors.js';

// Writes the hold in the caller's transaction (payment start) and throws HoldEndedError (410)
// when it is no longer active before its deadline. See holdsRepository.touchActive.
export async function touchActive(
    holdId: Types.ObjectId | string,
    session: Session,
    now: Date = new Date(),
): Promise<void> {
    if (!(await holdsRepository.touchActive(holdId, session, now))) throw new HoldEndedError();
}
