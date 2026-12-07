import { describe, expect, it, vi } from 'vitest';
import { captureLogs } from '../../../tests/logCapture.js';
import { startPaymentReconcileTimer } from '../service/index.js';

const result = { scanned: 0, settled: 0, waiting: 0, failed: 0 };

describe('startPaymentReconcileTimer', () => {
    it('runs once at start and again after each interval, never two at once', async () => {
        let active = 0;
        let overlap = false;
        const run = vi.fn(async () => {
            active += 1;
            if (active > 1) overlap = true;
            await new Promise((resolve) => setTimeout(resolve, 15));
            active -= 1;
            return result;
        });

        const timer = startPaymentReconcileTimer({ intervalMs: 20, run });
        await vi.waitFor(() => expect(run.mock.calls.length).toBeGreaterThanOrEqual(3), {
            timeout: 3000,
        });
        await timer.stop();

        expect(overlap).toBe(false);
        const calls = run.mock.calls.length;
        await new Promise((resolve) => setTimeout(resolve, 80));
        expect(run.mock.calls.length).toBe(calls);
    });

    it('survives a failed run, logging the error by name only', async () => {
        const logs = captureLogs();
        try {
            const run = vi
                .fn<() => Promise<typeof result>>()
                .mockRejectedValueOnce(new Error('SENTINEL-provider-text'))
                .mockResolvedValue(result);

            const timer = startPaymentReconcileTimer({ intervalMs: 10, run });
            await vi.waitFor(() => expect(run.mock.calls.length).toBeGreaterThanOrEqual(2), {
                timeout: 3000,
            });
            await timer.stop();

            expect(logs.text()).toContain('Payment reconcile run failed');
            expect(logs.text()).not.toContain('SENTINEL-provider-text');
        } finally {
            logs.restore();
        }
    });

    it('stop waits for the run in progress', async () => {
        let finished = false;
        const run = async (): Promise<typeof result> => {
            await new Promise((resolve) => setTimeout(resolve, 60));
            finished = true;
            return result;
        };

        const timer = startPaymentReconcileTimer({ intervalMs: 1000, run });
        await timer.stop();

        expect(finished).toBe(true);
    });
});
