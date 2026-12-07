import type { Session } from '../../../core/db/withTransaction.js';
import { holdsRepository } from '../db/repository/index.js';
import { holdCapFor } from './holdCap.js';

interface CapEvent {
    _id: unknown;
    startsAt: Date;
    tiers: readonly { id: string; salesEndAt?: Date | null | undefined }[];
}

// After an admin edit of the start or of a sales close (EBS-105): lowers the deadline of the
// event's active holds to the live cap (holdCap), in the caller's transaction. Every hold is cut
// at the event start; a hold with a line of a tier that has a sales close is cut at that close
// too. A deadline is only ever lowered. Holds already past the new cap end through the normal
// expiry scan, so stock returns exactly once; a hold under the payment lease is not ended here.
// Returns how many holds were lowered.
export async function capActiveHolds(event: CapEvent, session: Session): Promise<number> {
    const eventId = String(event._id);
    let lowered = await holdsRepository.capActive(eventId, event.startsAt, session);
    for (const tier of event.tiers) {
        const cap = holdCapFor(event, [tier.id]);
        lowered += await holdsRepository.capActive(eventId, cap, session, tier.id);
    }
    return lowered;
}
