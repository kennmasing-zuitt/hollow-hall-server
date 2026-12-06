import { logger } from '../../../core/logger.js';
import { safeError } from '../../../core/logging/safeError.js';
import { expireOverdue, type ExpireResult } from './expireOverdue.js';

export interface HoldExpiryTimer {
    // Stops new runs and waits for the one in progress. Call it before the database closes.
    stop(): Promise<void>;
}

export interface HoldExpiryTimerOptions {
    intervalMs: number;
    run?: () => Promise<ExpireResult>;
}

// The expiry timer of the API process. It runs once at start (holds that fell due while the API
// was down are ended at boot), then again `intervalMs` after each run ends: the next run is
// scheduled only when the previous one finished, so runs never overlap in this process (another
// process or a request may still race a run: the conditional write makes that safe). The timer is
// unref'ed and never throws: a failed run is logged by name and code only, and the next tick tries
// again. Holds ended only here and on request (DELETE, PUT), so stock comes back once.
export function startHoldExpiryTimer({
    intervalMs,
    run = () => expireOverdue(),
}: HoldExpiryTimerOptions): HoldExpiryTimer {
    let stopped = false;
    let timer: NodeJS.Timeout | undefined;
    let running: Promise<void> | undefined;

    const once = async (): Promise<void> => {
        try {
            report(await run());
        } catch (err) {
            logger.error('Hold expiry run failed', { error: safeError(err) });
        }
    };

    const tick = (): void => {
        timer = undefined;
        running = once().then(() => {
            running = undefined;
            if (!stopped) schedule();
        });
    };

    const schedule = (): void => {
        timer = setTimeout(tick, intervalMs);
        timer.unref();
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

function report(result: ExpireResult): void {
    if (result.failed > 0 || result.more) {
        logger.warn('Hold expiry needs another run', { ...result });
    } else if (result.expired > 0) {
        logger.info(`Hold expiry: ${result.expired} expired`);
    }
}
