import mongoose from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { intInRange } from '../../../core/config/utils/validators.js';
import { captureLogs, type LogCapture } from '../../../tests/logCapture.js';
import { buildHold } from '../../../tests/fixtures/index.js';
import { startHoldExpiryTimer, type ExpireResult } from '../service/index.js';
import { QUANTITY, expectConserved, gaLine, holdOf, insertEventWithHeld } from './holds.helpers.js';
import { remainingGa } from './expiry.helpers.js';

const NONE: ExpireResult = { scanned: 0, expired: 0, skipped: 0, failed: 0, more: false };
const INTERVAL = 30_000;

let logs: LogCapture;
beforeEach(() => {
    logs = captureLogs();
});
afterEach(() => {
    vi.useRealTimers();
    logs.restore();
});

describe('startHoldExpiryTimer', () => {
    it('runs once at start, then every interval after the previous run ended', async () => {
        vi.useFakeTimers();
        const run = vi.fn(async () => NONE);
        const timer = startHoldExpiryTimer({ intervalMs: INTERVAL, run });
        expect(run).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(INTERVAL - 1);
        expect(run).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(run).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(INTERVAL * 3);
        expect(run).toHaveBeenCalledTimes(5);

        await timer.stop();
    });

    it('never overlaps itself: a slow run delays the next one instead of running beside it', async () => {
        vi.useFakeTimers();
        let active = 0;
        let maxActive = 0;
        const run = vi.fn(async () => {
            active += 1;
            maxActive = Math.max(maxActive, active);
            await new Promise((resolve) => setTimeout(resolve, INTERVAL * 2.5));
            active -= 1;
            return NONE;
        });
        const timer = startHoldExpiryTimer({ intervalMs: INTERVAL, run });

        await vi.advanceTimersByTimeAsync(INTERVAL * 10);

        expect(maxActive).toBe(1);
        // runs take 2.5 intervals and start one interval after the last one ended
        expect(run).toHaveBeenCalledTimes(3);
        await timer.stop();
    });

    it('stop() waits for the run in progress and no run starts after it', async () => {
        vi.useFakeTimers();
        let finish!: () => void;
        const run = vi.fn(
            () =>
                new Promise<ExpireResult>((resolve) => {
                    finish = () => resolve(NONE);
                }),
        );
        const timer = startHoldExpiryTimer({ intervalMs: INTERVAL, run });
        let stopped = false;
        const stopping = timer.stop().then(() => (stopped = true));

        await vi.advanceTimersByTimeAsync(10);
        expect(stopped).toBe(false);
        finish();
        await stopping;
        expect(stopped).toBe(true);

        await vi.advanceTimersByTimeAsync(INTERVAL * 5);
        expect(run).toHaveBeenCalledTimes(1);
    });

    it('stop() between runs cancels the next one', async () => {
        vi.useFakeTimers();
        const run = vi.fn(async () => NONE);
        const timer = startHoldExpiryTimer({ intervalMs: INTERVAL, run });
        await vi.advanceTimersByTimeAsync(1);

        await timer.stop();
        await vi.advanceTimersByTimeAsync(INTERVAL * 5);

        expect(run).toHaveBeenCalledTimes(1);
    });

    it('logs a failing run by name only and keeps going', async () => {
        vi.useFakeTimers();
        const run = vi
            .fn<() => Promise<ExpireResult>>()
            .mockRejectedValueOnce(new Error('connect ECONNREFUSED mongodb://user:SENTINELPW@db/x'))
            .mockResolvedValue({ ...NONE, scanned: 1, expired: 1 });
        const timer = startHoldExpiryTimer({ intervalMs: INTERVAL, run });

        await vi.advanceTimersByTimeAsync(INTERVAL);

        expect(run).toHaveBeenCalledTimes(2);
        expect(logs.text()).toContain('Hold expiry run failed');
        expect(logs.text()).toContain('Hold expiry: 1 expired');
        expect(logs.text()).not.toContain('SENTINELPW');
        await timer.stop();
    });

    it('logs only when something happened: info for expired holds, warn for failures or more work', async () => {
        vi.useFakeTimers();
        const run = vi
            .fn<() => Promise<ExpireResult>>()
            .mockResolvedValueOnce(NONE)
            .mockResolvedValueOnce({ ...NONE, scanned: 5, expired: 5 })
            .mockResolvedValueOnce({ ...NONE, scanned: 2, expired: 1, failed: 1 })
            .mockResolvedValue({ ...NONE, scanned: 1000, expired: 1000, more: true });
        const timer = startHoldExpiryTimer({ intervalMs: INTERVAL, run });
        expect(logs.text()).toBe('');

        await vi.advanceTimersByTimeAsync(INTERVAL);
        expect(logs.lines().filter((l) => l.includes('info') && l.includes('Hold expiry: 5'))).toHaveLength(1); // prettier-ignore
        await vi.advanceTimersByTimeAsync(INTERVAL);
        expect(logs.lines().filter((l) => l.includes('warn') && l.includes('needs another run'))).toHaveLength(1); // prettier-ignore
        await vi.advanceTimersByTimeAsync(INTERVAL);
        expect(logs.lines().filter((l) => l.includes('needs another run'))).toHaveLength(2);
        await timer.stop();
    });

    it('does not keep the process alive (the timer is unref)', async () => {
        const spy = vi.spyOn(global, 'setTimeout');
        const timer = startHoldExpiryTimer({ intervalMs: INTERVAL, run: async () => NONE });
        await new Promise((resolve) => setImmediate(resolve));
        const handle = spy.mock.results.at(-1)?.value as NodeJS.Timeout;
        expect(handle.hasRef()).toBe(false);
        await timer.stop();
        spy.mockRestore();
    });
});

describe('HOLD_EXPIRY_INTERVAL_SECONDS validator', () => {
    const parse = (value: string): number => {
        const validator = intInRange(30, 60) as unknown as (spec: object) => {
            _parse: (input: string) => number;
        };
        return validator({})._parse(value);
    };

    it.each(['30', '45', '60'])('accepts %s', (value) => {
        expect(parse(value)).toBe(Number(value));
    });
    it.each(['29', '61', '0', '-30', '30.5', 'abc', ''])('rejects %s', (value) => {
        expect(() => parse(value)).toThrow();
    });
});

describe('restart recovery', () => {
    it('a fresh timer at boot ends holds that fell due while the API was down', async () => {
        const { event, hold } = await insertEventWithHeld([gaLine(3)], {
            expiresAt: new Date(Date.now() - 3 * 60 * 60_000),
        });
        const second = buildHold({
            eventId: event._id,
            items: [gaLine(1)],
            expiresAt: new Date(Date.now() - 60_000),
        });
        await mongoose.connection.collection('holds').insertOne({ ...second });
        await mongoose.connection
            .collection('events')
            .updateOne({ _id: event._id, 'tiers.id': 'ga' }, { $inc: { 'tiers.$.remaining': -1 } });
        expect(await remainingGa(event._id)).toBe(QUANTITY - 4);

        // The API "starts": the real scan runs at once, not after the first interval
        const timer = startHoldExpiryTimer({ intervalMs: INTERVAL });
        await timer.stop();

        expect(await holdOf(hold._id)).toMatchObject({ status: 'expired' });
        expect(await holdOf(second._id)).toMatchObject({ status: 'expired' });
        expect(await remainingGa(event._id)).toBe(QUANTITY);
        await expectConserved(event._id);
    });
});
