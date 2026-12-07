import type { Types } from 'mongoose';
import { withTransaction } from '../../../core/db/withTransaction.js';
import { logger } from '../../../core/logger.js';
import { safeError } from '../../../core/logging/safeError.js';
import { holdsRepository } from '../db/repository/index.js';
import { endHold } from './endHold.js';

export interface ReleaseEventHoldsOptions {
    now?: Date;
    // Holds read per query, and queries per run
    batchSize?: number;
    maxBatches?: number;
}

export interface ReleaseEventHoldsResult {
    // Ended by this run: active -> released, tickets back to the event
    released: number;
    // Not ended: under the payment lease (3A) or ended by someone else meanwhile. A leased hold
    // stays active and a later run ends it once its payment attempt is settled.
    skipped: number;
    failed: number;
    // The bound was reached with active holds still waiting
    more: boolean;
}

// Ends every active hold of a cancelled event (EBS-67): active -> released and the tickets back to
// `remaining`, each hold in its own short transaction through endHold, so the stock returns once
// however many runs, timers or DELETE calls race, and one bad hold cannot roll back the others.
// A hold that fails stays active and is retried by the next run; only its id and the error name,
// code and frames are logged.
export async function releaseEventHolds(
    eventId: Types.ObjectId | string,
    options: ReleaseEventHoldsOptions = {},
): Promise<ReleaseEventHoldsResult> {
    const { now = new Date(), batchSize = 50, maxBatches = 10 } = options;
    const result: ReleaseEventHoldsResult = { released: 0, skipped: 0, failed: 0, more: false };
    const tried: Types.ObjectId[] = [];

    for (let batch = 0; batch < maxBatches; batch++) {
        const ids = await holdsRepository.findActiveIdsByEvent(eventId, batchSize, tried);
        let progress = 0;
        for (const id of ids) {
            tried.push(id);
            try {
                const ended = await withTransaction((session) =>
                    endHold(id, 'released', session, now),
                );
                if (ended) result.released += 1;
                else result.skipped += 1;
                progress += 1;
            } catch (err) {
                result.failed += 1;
                logger.error('Hold release failed for one hold of a cancelled event', {
                    holdId: String(id),
                    error: safeError(err),
                });
            }
        }
        // Nothing could be ended in a whole batch: the database is probably down, so stop
        if (ids.length < batchSize || progress === 0) return result;
        if (batch === maxBatches - 1) result.more = true;
    }
    return result;
}
