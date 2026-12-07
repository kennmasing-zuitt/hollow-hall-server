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

// How many refunds of one batch are sent to the provider at the same time
const SEND_CONCURRENCY = 4;

// The same for many refunds (the event cancel, EBS-67): ONE tracked task that sends them with at
// most SEND_CONCURRENCY provider calls in flight, so a large cancel never opens hundreds of
// provider calls at once. Each step is the same advanceRefund as above; none opens a transaction.
// It never throws, and what it does not finish stays `pending` for the timer.
export function trackRefundSends(refs: readonly string[]): void {
    if (refs.length === 0) return;
    const queue = [...refs];
    const worker = async (): Promise<void> => {
        for (let ref = queue.shift(); ref !== undefined; ref = queue.shift()) {
            try {
                await advanceRefund(ref);
            } catch (err) {
                logger.error('Refund step failed', { ref, error: safeError(err) });
            }
        }
    };
    const task: Promise<void> = Promise.all(
        Array.from({ length: Math.min(SEND_CONCURRENCY, queue.length) }, worker),
    )
        .then(() => undefined)
        .finally(() => {
            running.delete(task);
        });
    running.add(task);
}

// Waits for the steps in progress: shutdown (before MongoDB closes) and tests.
export async function waitForRefundSends(): Promise<void> {
    while (running.size > 0) await Promise.all([...running]);
}
