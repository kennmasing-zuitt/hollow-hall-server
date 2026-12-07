import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderRejectedError } from '../../payments/service/index.js';
import { refundsService } from '../service/index.js';
import { bookingOf, refundCase, refundOf, useRefundKit } from './refunds.helpers.js';

const kit = useRefundKit();

afterEach(() => {
    vi.useRealTimers();
});

const HOURS = 60 * 60 * 1000;

describe('advanceRefund: only the provider settles a refund (AC5)', () => {
    it('a provider that has not finished leaves it pending, however long it takes', async () => {
        kit.fake.pendingRefunds = true;
        const c = await refundCase(kit, { attempts: 0, reason: 'late_payment' });

        expect(await refundsService.advance(c.ref)).toBe('waiting');
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(Date.now() + 72 * HOURS);
        expect(await refundsService.advance(c.ref)).toBe('waiting');
        expect(await refundsService.advance(c.ref)).toBe('waiting');

        const refund = await refundOf(c.ref);
        expect(refund).toMatchObject({ status: 'pending', attempts: 1 });
        // the provider id was saved, so the next read asks about that refund
        expect(refund.providerRefundId).toBe(kit.fake.refunds[0]?.id);
        expect(kit.fake.refunds).toHaveLength(1);
    });

    it('succeeded -> refunded, and the booking keeps its status', async () => {
        const c = await refundCase(kit, {
            attempts: 0,
            reason: 'late_payment',
            bookingStatus: 'failed',
        });

        expect(await refundsService.advance(c.ref)).toBe('settled');

        expect(await refundOf(c.ref)).toMatchObject({
            status: 'refunded',
            attempts: 1,
            providerRefundId: kit.fake.refunds[0]?.id,
        });
        const booking = await bookingOf(c.ref);
        expect(booking?.status).toBe('failed');
        expect(booking?.cancelledAt).toEqual(c.booking.cancelledAt);
    });

    it('a pending refund is settled by a later read once the provider decided', async () => {
        kit.fake.pendingRefunds = true;
        const c = await refundCase(kit, { attempts: 1 });
        await refundsService.advance(c.ref);
        const id = String((await refundOf(c.ref)).providerRefundId);

        kit.fake.resolveRefund(id, 'succeeded');
        expect(await refundsService.advance(c.ref)).toBe('settled');

        expect(await refundOf(c.ref)).toMatchObject({ status: 'refunded' });
        expect((await bookingOf(c.ref))?.status).toBe('cancelled');
    });

    it('failed at the provider -> failed; the booking stays cancelled', async () => {
        kit.fake.failNextRefund();
        const c = await refundCase(kit, { attempts: 1 });

        expect(await refundsService.advance(c.ref)).toBe('settled');

        expect(await refundOf(c.ref)).toMatchObject({ status: 'failed', attempts: 1 });
        expect((await bookingOf(c.ref))?.status).toBe('cancelled');
    });

    it('a refusal for good (ProviderRejectedError) -> failed', async () => {
        kit.fake.failNextCalls('refund', 1, new ProviderRejectedError('refund_refused'));
        const c = await refundCase(kit, { attempts: 1 });

        await refundsService.advance(c.ref);

        expect(await refundOf(c.ref)).toMatchObject({ status: 'failed' });
    });

    it('a refund that is not pending is left alone', async () => {
        const c = await refundCase(kit, { status: 'refunded' });
        const d = await refundCase(kit, { status: 'failed' });

        expect(await refundsService.advance(c.ref)).toBe('idle');
        expect(await refundsService.advance(d.ref)).toBe('idle');
        expect(await refundsService.advance('HHB-000000-0000')).toBe('idle');
        expect(kit.fake.calls.filter((x) => x.op === 'refund')).toHaveLength(0);
    });

    it('a late-payment refund on a failed booking ends refunded and the booking stays failed', async () => {
        const c = await refundCase(kit, {
            attempts: 0,
            reason: 'late_payment',
            bookingStatus: 'failed',
        });

        await refundsService.advance(c.ref);

        expect(await bookingOf(c.ref)).toMatchObject({
            status: 'failed',
            refund: { status: 'refunded', reason: 'late_payment' },
        });
    });

    it('an answer for another amount is not trusted: the refund stays pending', async () => {
        const c = await refundCase(kit, { attempts: 1 });
        const send = kit.fake.refund.bind(kit.fake);
        kit.fake.refund = async (input) => ({ ...(await send(input)), amountCentavos: 1 });

        expect(await refundsService.advance(c.ref)).toBe('waiting');

        expect(await refundOf(c.ref)).toMatchObject({ status: 'pending' });
    });
});
