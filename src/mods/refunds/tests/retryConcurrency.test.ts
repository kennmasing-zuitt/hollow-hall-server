import { describe, expect, it } from 'vitest';
import { signedInClient } from '../../auth/tests/auth.helpers.js';
import { refundsService, waitForRefundSends } from '../service/index.js';
import { adminClient, postRetry, refundCase, refundOf, useRefundKit } from './refunds.helpers.js';

const kit = useRefundKit();

describe('competing refund retries (AC4)', () => {
    it('5 parallel retries: one 200, four 409, attempts +1 once, one provider send', async () => {
        const c = await refundCase(kit, { status: 'failed', attempts: 1 });
        const admins = await Promise.all(
            Array.from(
                { length: 5 },
                async (_, i) =>
                    (await signedInClient({ admin: true, email: `admin${i}@example.com` })).client,
            ),
        );

        const results = await Promise.all(admins.map((admin) => postRetry(admin, c.ref)));
        await waitForRefundSends();

        expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
        for (const loser of results.filter((r) => r.status === 409)) {
            expect(loser.body).toMatchObject({ code: 'not_failed' });
        }
        expect(await refundOf(c.ref)).toMatchObject({ status: 'refunded', attempts: 2 });
        expect(kit.fake.calls.filter((x) => x.op === 'refund')).toHaveLength(1);
        expect(kit.fake.refunds).toHaveLength(1);
    });

    it('the same admin pressing retry twice at once gets one 200 and one 409', async () => {
        const c = await refundCase(kit, { status: 'failed', attempts: 3 });
        const admin = await adminClient();

        const [a, b] = await Promise.all([postRetry(admin, c.ref), postRetry(admin, c.ref)]);
        await waitForRefundSends();

        expect([a.status, b.status].sort()).toEqual([200, 409]);
        expect((await refundOf(c.ref)).attempts).toBe(4);
    });

    it('a retry racing the timer pass still makes one refund at the provider', async () => {
        const c = await refundCase(kit, { status: 'failed', attempts: 1 });
        const admin = await adminClient();

        await postRetry(admin, c.ref).expect(200);
        // the timer finds the refund pending while the background send may still run
        await Promise.all([
            refundsService.reconcile({ staleAfterMs: -1_000 }),
            refundsService.reconcile({ staleAfterMs: -1_000 }),
        ]);
        await waitForRefundSends();

        expect(kit.fake.refunds).toHaveLength(1);
        expect(await refundOf(c.ref)).toMatchObject({ status: 'refunded', attempts: 2 });
    });
});
