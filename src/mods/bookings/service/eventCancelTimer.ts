import { logger } from '../../../core/logger.js';
import { safeError } from '../../../core/logging/safeError.js';
import { eventsService } from '../../events/service/index.js';
import { drainEventCancel, type DrainOptions } from './drainEventCancel.js';

export interface EventCancelResumeResult {
    events: number;
    released: number;
    cancelled: number;
    failed: number;
}

const PAGE = 100;

// Finishes the work of event cancels a restart or a failure interrupted (EBS-67): walks the ids of
// the cancelled events and drains each one. An event with nothing left costs two indexed reads.
// TODO(EBS-67): every cancelled event is checked at every tick; fine at this size, and a "work
// left" marker would need a model change that only Kenneth can approve.
export async function resumeEventCancels(
    options: DrainOptions = {},
): Promise<EventCancelResumeResult> {
    const result: EventCancelResumeResult = { events: 0, released: 0, cancelled: 0, failed: 0 };
    let after: string | undefined;
    for (;;) {
        const ids = await eventsService.listCancelledEventIds(PAGE, after);
        for (const id of ids) {
            result.events += 1;
            try {
                const drain = await drainEventCancel(id, options);
                result.released += drain.released;
                result.cancelled += drain.cancelled;
                result.failed += drain.failed;
            } catch (err) {
                result.failed += 1;
                logger.error('Event cancel resume failed for one event', {
                    eventId: id,
                    error: safeError(err),
                });
            }
        }
        if (ids.length < PAGE) return result;
        after = ids[ids.length - 1];
    }
}

export interface EventCancelTimer {
    // Stops new runs and waits for the one in progress. Call it before the database closes.
    stop(): Promise<void>;
}

export interface EventCancelTimerOptions {
    intervalMs: number;
    run?: () => Promise<EventCancelResumeResult>;
}

// The same timer shape as the hold expiry and refund timers: one run at start (a cancel cut short
// by a restart), then `intervalMs` after each run ends, so runs never overlap in this process.
// Unref'ed; it never throws; a failed run is logged by name and code only.
export function startEventCancelTimer({
    intervalMs,
    run = () => resumeEventCancels(),
}: EventCancelTimerOptions): EventCancelTimer {
    let stopped = false;
    let timer: NodeJS.Timeout | undefined;
    let running: Promise<void> | undefined;

    const once = async (): Promise<void> => {
        try {
            const result = await run();
            if (result.failed > 0)
                logger.warn('Event cancel resume needs another run', { ...result });
        } catch (err) {
            logger.error('Event cancel resume run failed', { error: safeError(err) });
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
