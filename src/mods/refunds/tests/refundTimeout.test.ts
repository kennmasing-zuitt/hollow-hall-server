import { describe, expect, it } from 'vitest';
import { refundsService, waitForRefundSends } from '../service/index.js';
import { adminClient, postRetry, refundCase, refundOf, useRefundKit } from './refunds.helpers.js';

const kit = useRefundKit();

describe('a provider that applies the refund and then times out (AC4)', () => {
    it('stays pending, writes nothing, and the next pass re-sends with the SAME key: one refund', async () => {
        kit.fake.loseNextRefundAnswers();
        const c = await refundCase(kit, { attempts: 0, reason: 'late_payment' });

        expect(await refundsService.advance(c.ref)).toBe('waiting');
        const afterTimeout = await refundOf(c.ref);
        expect(afterTimeout).toMatchObject({ status: 'pending', attempts: 1 });
        expect(afterTimeout.providerRefundId).toBeUndefined();
        expect(kit.fake.refunds).toHaveLength(1);

        expect(await refundsService.advance(c.ref)).toBe('settled');

        const sends = kit.fake.calls.filter((x) => x.op === 'refund');
        expect(sends).toHaveLength(2);
        expect((sends[0]?.arg as { idempotencyKey: string }).idempotencyKey).toBe(
            (sends[1]?.arg as { idempotencyKey: string }).idempotencyKey,
        );
        expect(kit.fake.refunds).toHaveLength(1);
        expect(await refundOf(c.ref)).toMatchObject({
            status: 'refunded',
            attempts: 1,
            providerRefundId: kit.fake.refunds[0]?.id,
        });
    });

    it('a timeout on the first send of a retry is finished by the timer scan, still one refund', async () => {
        kit.fake.loseNextRefundAnswers();
        const c = await refundCase(kit, { status: 'failed', attempts: 1 });
        const admin = await adminClient();

        await postRetry(admin, c.ref).expect(200);
        await waitForRefundSends();
        expect(await refundOf(c.ref)).toMatchObject({ status: 'pending', attempts: 2 });

        const run = await refundsService.reconcile({ staleAfterMs: -1_000 });

        expect(run).toMatchObject({ scanned: 1, settled: 1 });
        expect(kit.fake.refunds).toHaveLength(1);
        expect(await refundOf(c.ref)).toMatchObject({ status: 'refunded', attempts: 2 });
    });

    it('replaying the retry request after it succeeded is 409 and sends nothing', async () => {
        const c = await refundCase(kit, { status: 'failed', attempts: 1 });
        const admin = await adminClient();
        await postRetry(admin, c.ref).expect(200);
        await waitForRefundSends();
        const sends = kit.fake.calls.filter((x) => x.op === 'refund').length;

        const replay = await postRetry(admin, c.ref).expect(409);
        await waitForRefundSends();

        expect(replay.body).toMatchObject({ code: 'not_failed' });
        expect(kit.fake.calls.filter((x) => x.op === 'refund')).toHaveLength(sends);
        expect((await refundOf(c.ref)).attempts).toBe(2);
    });

    it('a failed attempt retried again gets a new key each time', async () => {
        const c = await refundCase(kit, { attempts: 1 });
        const admin = await adminClient();
        kit.fake.failNextRefund(2);

        await refundsService.advance(c.ref);
        await postRetry(admin, c.ref).expect(200);
        await waitForRefundSends();
        await postRetry(admin, c.ref).expect(200);
        await waitForRefundSends();

        const keys = kit.fake.calls
            .filter((x) => x.op === 'refund')
            .map((x) => (x.arg as { idempotencyKey: string }).idempotencyKey);
        expect(keys).toEqual([
            `refund-${c.paymentRef}-1`,
            `refund-${c.paymentRef}-2`,
            `refund-${c.paymentRef}-3`,
        ]);
        expect(await refundOf(c.ref)).toMatchObject({ status: 'refunded', attempts: 3 });
    });
});
