import type { Types } from 'mongoose';
import type { Session } from '../../../core/db/withTransaction.js';
import { eventsService } from '../../events/service/index.js';
import { holdsRepository } from '../db/repository/index.js';
import { leaseHolds } from './paymentLease.js';

// active -> expired | released and the hold's tickets back to the event, in the caller's
// transaction. Returns false when the hold had already ended (another writer won): stock is
// returned once, by the writer that ended it. The TTL index later deletes the record and never
// touches stock. The expiry timer (expireOverdue) and the release route both end a hold here, so
// the payment lease lands in this one place: a hold whose payment attempt is `processing` is
// skipped (returns false) until 15 minutes past `expiresAt` (see paymentLease.ts).
export async function endHold(
    holdId: Types.ObjectId | string,
    reason: 'expired' | 'released',
    session: Session,
    now: Date = new Date(),
): Promise<boolean> {
    const current = await holdsRepository.findById(holdId, session);
    if (current?.status === 'active' && (await leaseHolds(current, session, now))) return false;
    const hold = await holdsRepository.transitionHold(holdId, reason, session, now);
    if (!hold) return false;
    await eventsService.returnStock(hold.eventId, hold.items, session);
    return true;
}
