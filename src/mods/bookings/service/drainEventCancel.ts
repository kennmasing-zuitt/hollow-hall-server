import type { Types } from 'mongoose';
import { withTransaction } from '../../../core/db/withTransaction.js';
import { logger } from '../../../core/logger.js';
import { safeError } from '../../../core/logging/safeError.js';
import { holdsService } from '../../holds/service/index.js';
import { refundsService } from '../../refunds/service/index.js';
import { bookingsRepository } from '../db/repository/index.js';
import { cancelBookingTx } from './cancelBooking.js';
import { BookingCancelConflictError } from './errors.js';

export interface DrainOptions {
    now?: Date;
    // Items read per query, and queries per phase. One run does at most batchSize x maxBatches
    // holds and as many bookings; the rest waits for the next run (more: true).
    batchSize?: number;
    maxBatches?: number;
}

export interface DrainResult {
    // Active holds ended by this run (tickets back to `remaining`)
    released: number;
    // Holds left as they were (under the payment lease, or ended by someone else meanwhile)
    holdsSkipped: number;
    // Confirmed bookings this run moved to `cancelled`, each with its refund intent
    cancelled: number;
    // Bookings another writer cancelled first (the buyer's own cancel): nothing to do
    skipped: number;
    // Items whose own transaction failed: they stay as they were and a later run retries them
    failed: number;
    // A bound was reached with work still waiting
    more: boolean;
}

// The work list of a cancelled event is the data itself: its `active` holds and its `confirmed`
// bookings (EBS-67). Nothing is stored about the job, so a restart, a repeat of the cancel and the
// timer all derive the same list, and the conditional writes make each item happen once.
//   1. The active holds end through the holds service (tickets back; a hold under the payment
//      lease is skipped, and a later run ends it once its payment attempt has settled).
//   2. Every confirmed booking is cancelled with the same transition as the buyer's cancel
//      (`cancelBookingTx`, reason `event_cancelled`): its own short transaction, which moves the
//      booking, returns the sold tickets and records the refund intent together.
// The refunds are sent to the provider after each page committed, never inside a transaction.
// A failing item is logged by reference and error name and code only, and never stops the others.
export async function drainEventCancel(
    eventId: Types.ObjectId | string,
    options: DrainOptions = {},
): Promise<DrainResult> {
    const { now = new Date(), batchSize = 50, maxBatches = 10 } = options;
    const holds = await holdsService.releaseEventHolds(eventId, { now, batchSize, maxBatches });
    const result: DrainResult = {
        released: holds.released,
        holdsSkipped: holds.skipped,
        cancelled: 0,
        skipped: 0,
        failed: holds.failed,
        more: holds.more,
    };

    const tried: string[] = [];
    for (let batch = 0; batch < maxBatches; batch++) {
        const refs = await bookingsRepository.findConfirmedRefsByEvent(eventId, batchSize, tried);
        const toSend: string[] = [];
        let progress = 0;
        for (const ref of refs) {
            tried.push(ref);
            try {
                const { refundCreated } = await withTransaction((session) =>
                    cancelBookingTx(ref, { reason: 'event_cancelled' }, session, now),
                );
                result.cancelled += 1;
                progress += 1;
                if (refundCreated) toSend.push(ref);
            } catch (err) {
                if (err instanceof BookingCancelConflictError) {
                    result.skipped += 1;
                    progress += 1;
                } else {
                    result.failed += 1;
                    logger.error('Booking cancel failed for one booking of a cancelled event', {
                        ref,
                        error: safeError(err),
                    });
                }
            }
        }
        refundsService.trackSendMany(toSend);
        // Nothing could be cancelled in a whole batch: the database is probably down, so stop
        if (refs.length < batchSize || progress === 0) break;
        if (batch === maxBatches - 1) result.more = true;
    }

    if (result.released + result.cancelled + result.failed > 0 || result.more) {
        // Counts only: no booking, buyer or event data
        logger.info('Event cancel drain', { ...result });
    }
    return result;
}
