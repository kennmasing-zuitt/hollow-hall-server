import { logger } from '../../../core/logger.js';
import { safeError } from '../../../core/logging/safeError.js';
import { advanceRefund } from './advanceRefund.js';

const running = new Set<Promise<void>>();

// Starts the provider step of one refund without making the caller wait for the provider (the
// retry route answers `pending` at once). It never throws: a failure is logged by name and code
// only, and the refund stays `pending` for the timer to finish.
export function trackRefundSend(ref: string): void {
    const task: Promise<void> = advanceRefund(ref)
        .then(() => undefined)
        .catch((err: unknown) => {
            logger.error('Refund step failed', { ref, error: safeError(err) });
        })
        .finally(() => {
            running.delete(task);
        });
    running.add(task);
}

// Waits for the steps in progress: shutdown (before MongoDB closes) and tests.
export async function waitForRefundSends(): Promise<void> {
    while (running.size > 0) await Promise.all([...running]);
}
