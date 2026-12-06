import type { HoldEventView } from '../../events/service/index.js';
import { eventsService } from '../../events/service/index.js';
import type { HoldRecord } from '../db/hold.types.js';

// A hold and the live event beside it, for the response. The event is read after the hold's
// transaction commits, so `remaining` in the tiers is what is left now.
export interface HoldResult {
    hold: HoldRecord;
    event: HoldEventView | null;
}

export async function withLiveEvent(hold: HoldRecord): Promise<HoldResult> {
    return { hold, event: await eventsService.holdEvent(hold.eventId) };
}
