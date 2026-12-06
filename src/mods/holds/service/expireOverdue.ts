import type { Types } from 'mongoose';
import { logger } from '../../../core/logger.js';
import { safeError } from '../../../core/logging/safeError.js';
import { withTransaction } from '../../../core/db/withTransaction.js';
import { holdsRepository } from '../db/repository/index.js';
import { endHold } from './endHold.js';

export interface ExpireOptions {
    now?: Date;
    // Holds read per query, and queries per run: 100 x 10 = at most 1000 holds per tick. Work left
    // after that waits for the next tick, so one run never holds the process for long.
    batchSize?: number;
    maxBatches?: number;
}

export interface ExpireResult {
    scanned: number;
    expired: number;
    // Ended by someone else between the scan and the write (DELETE, another scanner, payment)
    skipped: number;
    failed: number;
    // The bound was reached with overdue holds still waiting
    more: boolean;
}

// Ends every active hold whose deadline has passed: active -> expired, tickets back to the event.
// Each hold has its own transaction through endHold's conditional write, so a competing scanner,
// DELETE or payment can win a hold but the stock never returns twice, and one bad hold cannot
// roll back the others. A hold that fails stays active and is retried at the next tick; only its
// id and the error name, code and frames are logged (never the purchaser, e-mail, user id or
// the error message). A batch in which no hold could be ended stops the run (the database is
// probably down): no retry loop, the next tick tries again.
export async function expireOverdue(options: ExpireOptions = {}): Promise<ExpireResult> {
    const { now = new Date(), batchSize = 100, maxBatches = 10 } = options;
    const result: ExpireResult = { scanned: 0, expired: 0, skipped: 0, failed: 0, more: false };
    const failedIds: Types.ObjectId[] = [];

    for (let batch = 0; batch < maxBatches; batch++) {
        const ids = await holdsRepository.findOverdueIds(now, batchSize, failedIds);
        result.scanned += ids.length;
        let progress = 0;
        for (const id of ids) {
            try {
                const ended = await withTransaction((session) =>
                    endHold(id, 'expired', session, now),
                );
                if (ended) result.expired += 1;
                else result.skipped += 1;
                progress += 1;
            } catch (err) {
                result.failed += 1;
                failedIds.push(id);
                logger.error('Hold expiry failed for one hold', {
                    holdId: String(id),
                    error: safeError(err),
                });
            }
        }
        if (ids.length < batchSize || progress === 0) return result;
        if (batch === maxBatches - 1) result.more = true;
    }
    return result;
}
