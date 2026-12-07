import { withTransaction } from '../../../core/db/withTransaction.js';
import { logger } from '../../../core/logger.js';
import { safeError } from '../../../core/logging/safeError.js';
import { ConflictError } from '../../../shared/errors/AppError.js';
import { eventsService } from '../../events/service/index.js';
import { bookingsRepository } from '../db/repository/index.js';
import { drainEventCancel, type DrainOptions, type DrainResult } from './drainEventCancel.js';

export interface CancelEventResult {
    // The number of bookings whose refund was STARTED because of this cancel: the refund intent is
    // recorded (and sent to the provider after the commit). It is not the number the provider has
    // confirmed (Kenneth, decision 4A). The state of each refund stays visible in the refund reads.
    refundedCount: number;
    drain: DrainResult;
}

// POST /admin/events/:id/cancel (EBS-67), in two steps:
//   1. One short transaction flips the event to `cancelled` and clears the pick (404 for no such
//      event, 409 when it is already cancelled). When it commits, the work exists: the holds and
//      the confirmed bookings of a cancelled event are the durable work list.
//   2. `drainEventCancel` works through that list in bounded pages (one transaction per item) and
//      sends the refunds after commit. A failure here never undoes step 1: the item stays as it
//      was, and a repeat of the call, or the timer, finishes it.
// A repeat of the call answers 409 but still runs the drain once (best effort), so an admin who
// sees a half-finished cancel can simply press the button again.
export async function cancelEvent(
    eventId: string,
    options: DrainOptions = {},
): Promise<CancelEventResult> {
    try {
        await withTransaction((session) =>
            eventsService.admin.markEventCancelled(eventId, session),
        );
    } catch (err) {
        if (err instanceof ConflictError) {
            await drainEventCancel(eventId, options).catch((drainErr: unknown) => {
                logger.error('Event cancel recovery failed', { error: safeError(drainErr) });
            });
        }
        throw err;
    }
    const drain = await drainEventCancel(eventId, options);
    const [totals] = await bookingsRepository.eventRefundTotals([eventId]);
    return { refundedCount: totals?.startedCount ?? 0, drain };
}
