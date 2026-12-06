import { logger } from '../../../../core/logger.js';
import { safeError } from '../../../../core/logging/safeError.js';

const running = new Set<Promise<void>>();

// The one place a request hands work to the process after it has answered (the reset email).
// The task never runs inside the request's call stack, and a failure is logged in safe form
// (name, code, frames) and never thrown, so nothing leaks into the answer or crashes the process.
export function runInBackground(name: string, task: () => Promise<void>): void {
    const promise = Promise.resolve()
        .then(task)
        .catch((err: unknown) => {
            logger.error('Background task failed', { task: name, error: safeError(err) });
        })
        .finally(() => {
            running.delete(promise);
        });
    running.add(promise);
}

// Resolves when every task started so far has finished. Tests await it; a graceful shutdown can too.
export async function waitForBackgroundTasks(): Promise<void> {
    while (running.size > 0) await Promise.allSettled([...running]);
}
