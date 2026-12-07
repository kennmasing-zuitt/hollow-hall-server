import mongoose from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { refundsService, startRefundTimer } from '../service/index.js';
import { refundCase, refundOf, useRefundKit } from './refunds.helpers.js';

const kit = useRefundKit();
const OLD = (): Date => new Date(Date.now() - 5 * 60_000);

describe('restart recovery (AC6): the first run of the timer finishes what a restart left', () => {
    it('settles a late-payment intent never sent (attempts 0) and an attempt sent without an answer (attempts 1, no provider id)', async () => {
        const late = await refundCase(kit, {
            attempts: 0,
            reason: 'late_payment',
            bookingStatus: 'failed',
            updatedAt: OLD(),
        });
        const lost = await refundCase(kit, { attempts: 1, updatedAt: OLD() });
        const done = vi.fn();

        const timer = startRefundTimer({
            intervalMs: 60_000,
            run: async () => {
                const result = await refundsService.reconcile();
                done(result);
                return result;
            },
        });
        await vi.waitFor(() => expect(done).toHaveBeenCalled(), { timeout: 5000 });
        await timer.stop();

        expect(done).toHaveBeenCalledWith(expect.objectContaining({ scanned: 2, settled: 2 }));
        expect(await refundOf(late.ref)).toMatchObject({ status: 'refunded', attempts: 1 });
        expect(await refundOf(lost.ref)).toMatchObject({ status: 'refunded', attempts: 1 });
        expect(kit.fake.refunds).toHaveLength(2);
    });

    it('reads back a refund the provider accepted but had not finished', async () => {
        kit.fake.pendingRefunds = true;
        const c = await refundCase(kit, { attempts: 1, updatedAt: OLD() });
        await refundsService.advance(c.ref);
        const providerRefundId = String((await refundOf(c.ref)).providerRefundId);
        kit.fake.resolveRefund(providerRefundId, 'succeeded');

        const run = await refundsService.reconcile({ staleAfterMs: -1_000 });

        expect(run).toMatchObject({ scanned: 1, settled: 1 });
        expect(await refundOf(c.ref)).toMatchObject({ status: 'refunded' });
        expect(kit.fake.refunds).toHaveLength(1);
    });

    it('leaves a failed refund failed until an admin retries it, and skips ones touched a moment ago', async () => {
        const failed = await refundCase(kit, { status: 'failed', updatedAt: OLD() });
        const fresh = await refundCase(kit, { attempts: 1 });

        const run = await refundsService.reconcile();

        expect(run.scanned).toBe(0);
        expect(await refundOf(failed.ref)).toMatchObject({ status: 'failed' });
        expect(await refundOf(fresh.ref)).toMatchObject({ status: 'pending' });
        expect(kit.fake.calls.filter((x) => x.op === 'refund')).toHaveLength(0);
    });

    it('one refund the provider cannot answer for does not stop the others', async () => {
        kit.fake.failNextCalls('refund');
        const first = await refundCase(kit, {
            attempts: 1,
            updatedAt: new Date(Date.now() - 9 * 60_000),
        });
        const second = await refundCase(kit, { attempts: 1, updatedAt: OLD() });

        const run = await refundsService.reconcile();

        expect(run).toMatchObject({ scanned: 2, settled: 1, waiting: 1, failed: 0 });
        expect(await refundOf(first.ref)).toMatchObject({ status: 'pending' });
        expect(await refundOf(second.ref)).toMatchObject({ status: 'refunded' });
    });

    it('walks past refunds that stay pending: one run sends a newer intent that was never sent (batchSize 2)', async () => {
        kit.fake.pendingRefunds = true;
        const stuck = [];
        for (const minutes of [30, 20]) {
            const c = await refundCase(kit, { attempts: 1 });
            await refundsService.advance(c.ref);
            const old = new Date(Date.now() - minutes * 60_000);
            await mongoose.connection
                .collection('bookings')
                .updateOne({ ref: c.ref }, { $set: { 'refund.updatedAt': old } });
            stuck.push(c);
        }
        const unsent = await refundCase(kit, {
            attempts: 0,
            reason: 'late_payment',
            bookingStatus: 'failed',
            updatedAt: new Date(Date.now() - 10 * 60_000),
        });
        const sentBefore = kit.fake.calls.filter((x) => x.op === 'refund').length;

        const run = await refundsService.reconcile({ batchSize: 2 });

        expect(run).toMatchObject({ scanned: 3, settled: 0, waiting: 3, failed: 0 });
        expect(await refundOf(unsent.ref)).toMatchObject({ status: 'pending', attempts: 1 });
        expect((await refundOf(unsent.ref)).providerRefundId).toBeTruthy();
        // The two stuck refunds were only read back; the third was sent once
        expect(kit.fake.refunds).toHaveLength(3);
        expect(kit.fake.calls.filter((x) => x.op === 'refund').length).toBeGreaterThan(sentBefore);
        // Their last-change stamp was not used as a "checked at" mark
        const stamp = (await refundOf(stuck[0]!.ref)).updatedAt as Date;
        expect(Date.now() - stamp.getTime()).toBeGreaterThan(25 * 60_000);
    });

    it('survives a failed run, and stop waits for the run in progress', async () => {
        const run = vi
            .fn<
                () => Promise<{ scanned: number; settled: number; waiting: number; failed: number }>
            >()
            .mockRejectedValueOnce(new Error('boom'))
            .mockResolvedValue({ scanned: 0, settled: 0, waiting: 0, failed: 0 });

        const timer = startRefundTimer({ intervalMs: 10, run });
        await vi.waitFor(() => expect(run.mock.calls.length).toBeGreaterThanOrEqual(3), {
            timeout: 3000,
        });
        await timer.stop();

        const calls = run.mock.calls.length;
        await new Promise((resolve) => setTimeout(resolve, 60));
        expect(run.mock.calls.length).toBe(calls);
    });
});
