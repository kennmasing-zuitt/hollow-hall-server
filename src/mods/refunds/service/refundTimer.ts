import { logger } from '../../../core/logger.js';
import { safeError } from '../../../core/logging/safeError.js';
import { reconcileRefunds, type RefundReconcileResult } from './reconcileRefunds.js';

export interface RefundTimer {
    // Stops new runs and waits for the one in progress. Call it before the database closes.
    stop(): Promise<void>;
}

export interface RefundTimerOptions {
    intervalMs: number;
    run?: () => Promise<RefundReconcileResult>;
}

// The reconcile timer of the API process (the same shape as the hold expiry timer): one run at
// start (refunds left `pending` by a restart), then `intervalMs` after each run ends, so runs
// never overlap here. Unref'ed; it never throws; a failed run is logged by name and code only.
export function startRefundTimer({
    intervalMs,
    run = () => reconcileRefunds(),
}: RefundTimerOptions): RefundTimer {
    let stopped = false;
    let timer: NodeJS.Timeout | undefined;
    let running: Promise<void> | undefined;

    const once = async (): Promise<void> => {
        try {
            const result = await run();
            if (result.failed > 0) logger.warn('Refund reconcile needs another run', { ...result });
            else if (result.settled > 0) logger.info(`Refund reconcile: ${result.settled} settled`);
        } catch (err) {
            logger.error('Refund reconcile run failed', { error: safeError(err) });
        }
    };

    const schedule = (): void => {
        timer = setTimeout(tick, intervalMs);
        timer.unref();
    };

    const tick = (): void => {
        timer = undefined;
        running = once().then(() => {
            running = undefined;
            if (!stopped) schedule();
        });
    };

    tick();

    return {
        async stop(): Promise<void> {
            stopped = true;
            if (timer) clearTimeout(timer);
            timer = undefined;
            await running;
        },
    };
}
