import { describe, expect, it } from 'vitest';
import { bookingsService } from '../../bookings/service/index.js';
import { refundsService } from '../service/index.js';
import { bookingOf, refundCase, refundOf, useRefundKit } from './refunds.helpers.js';

const kit = useRefundKit();

describe('duplicate and old provider answers (AC6)', () => {
    it('the same provider answer applied twice changes nothing the second time', async () => {
        const c = await refundCase(kit, { attempts: 1 });
        const key = `refund-${c.paymentRef}-1`;
        expect(await bookingsService.settleRefund(c.ref, key, 'refunded', 're_1')).toBe(true);
        const once = await bookingOf(c.ref);

        const again = await bookingsService.settleRefund(
            c.ref,
            key,
            'refunded',
            're_1',
            new Date(Date.now() + 60_000),
        );

        expect(again).toBe(false);
        expect(await bookingOf(c.ref)).toEqual(once);
    });

    it('an answer about an older attempt (stale key) is a no-op: attempts and updatedAt stay', async () => {
        const c = await refundCase(kit, { attempts: 2, status: 'pending' });
        const before = await refundOf(c.ref);

        const old = await bookingsService.settleRefund(
            c.ref,
            `refund-${c.paymentRef}-1`,
            'failed',
            're_old',
            new Date(Date.now() + 60_000),
        );

        expect(old).toBe(false);
        expect(await refundOf(c.ref)).toEqual(before);
    });

    it('a late "failed" for a refund that already succeeded cannot undo it', async () => {
        const c = await refundCase(kit, { attempts: 1 });
        await refundsService.advance(c.ref);
        const done = await refundOf(c.ref);
        expect(done.status).toBe('refunded');

        const late = await bookingsService.settleRefund(
            c.ref,
            String(done.idempotencyKey),
            'failed',
        );

        expect(late).toBe(false);
        expect(await refundOf(c.ref)).toEqual(done);
    });

    it('a provider id is saved once; a second one for the same attempt is ignored', async () => {
        const c = await refundCase(kit, { attempts: 1 });
        const key = `refund-${c.paymentRef}-1`;

        expect(await bookingsService.setRefundProviderId(c.ref, key, 're_a')).toBe(true);
        expect(await bookingsService.setRefundProviderId(c.ref, key, 're_b')).toBe(false);
        expect((await refundOf(c.ref)).providerRefundId).toBe('re_a');
    });

    it('a claim needs the status and attempt count the caller read: a stale claim loses', async () => {
        const c = await refundCase(kit, { status: 'failed', attempts: 1 });
        const claim = { status: 'failed' as const, attempts: 1, idempotencyKey: 'k-2' };

        expect(await bookingsService.claimRefundAttempt(c.ref, claim)).toBe(true);
        expect(await bookingsService.claimRefundAttempt(c.ref, claim)).toBe(false);
        expect(await refundOf(c.ref)).toMatchObject({ attempts: 2, status: 'pending' });
    });
});
