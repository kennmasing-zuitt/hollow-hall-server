import { afterEach, describe, expect, it, vi } from 'vitest';
import { paymentsService } from '../../payments/service/index.js';
import { refundsService, waitForRefundSends } from '../service/index.js';
import { refundCase, refundOf, useRefundKit } from './refunds.helpers.js';

const kit = useRefundKit();

afterEach(() => {
    vi.restoreAllMocks();
});

// The event cancel (EBS-67) hands many refunds over at once
describe('refundsService.trackSendMany', () => {
    it('sends every refund once, with at most 4 provider calls in flight', async () => {
        const cases = [];
        for (let i = 0; i < 9; i += 1) cases.push(await refundCase(kit, { attempts: 1 }));
        let inFlight = 0;
        let peak = 0;
        const send = paymentsService.sendProviderRefund.bind(paymentsService);
        vi.spyOn(paymentsService, 'sendProviderRefund').mockImplementation(async (input) => {
            inFlight += 1;
            peak = Math.max(peak, inFlight);
            await new Promise((resolve) => setTimeout(resolve, 15));
            try {
                return await send(input);
            } finally {
                inFlight -= 1;
            }
        });

        refundsService.trackSendMany(cases.map((c) => c.ref));
        await waitForRefundSends();

        expect(peak).toBeGreaterThan(1);
        expect(peak).toBeLessThanOrEqual(4);
        expect(kit.fake.refunds).toHaveLength(9);
        for (const c of cases) expect(await refundOf(c.ref)).toMatchObject({ status: 'refunded' });
    });

    it('does nothing for an empty list, and one failing refund does not stop the others', async () => {
        refundsService.trackSendMany([]);
        const good = await refundCase(kit, { attempts: 1 });
        const bad = await refundCase(kit, { attempts: 1 });
        const send = paymentsService.sendProviderRefund.bind(paymentsService);
        vi.spyOn(paymentsService, 'sendProviderRefund').mockImplementation((input) =>
            input.paymentId === String(bad.payment._id)
                ? Promise.reject(new Error('boom: not a provider error'))
                : send(input),
        );

        refundsService.trackSendMany([bad.ref, good.ref]);
        await waitForRefundSends();

        expect(await refundOf(good.ref)).toMatchObject({ status: 'refunded' });
        expect(await refundOf(bad.ref)).toMatchObject({ status: 'pending' });
    });
});
