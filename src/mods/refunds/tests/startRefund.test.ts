import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { seedPaidBooking, buildPaidBooking } from '../../../tests/fixtures/index.js';
import { withTransaction } from '../../../core/db/withTransaction.js';
import { RefundNotFoundError, refundsService } from '../service/index.js';
import { bookingOf, refundOf, useRefundKit } from './refunds.helpers.js';

const kit = useRefundKit();

const paidBooking = async (): Promise<{ ref: string; paymentRef: string; total: number }> => {
    const { booking, payment } = await seedPaidBooking({ qty: 2 });
    return { ref: booking.ref, paymentRef: payment.ref, total: payment.amountCentavos };
};

describe('startRefund (internal, idempotent)', () => {
    it('records one pending intent for the whole captured amount, with attempt 1 and its key', async () => {
        const { ref, paymentRef, total } = await paidBooking();

        const started = await refundsService.startRefund({
            bookingRef: ref,
            reason: 'buyer_cancel',
        });

        expect(started.created).toBe(true);
        expect(await refundOf(ref)).toMatchObject({
            status: 'pending',
            amountCentavos: total,
            reason: 'buyer_cancel',
            attempts: 1,
            idempotencyKey: `refund-${paymentRef}-1`,
        });
        // an intent only: nothing was sent, and the booking itself is untouched
        expect(kit.fake.calls.filter((c) => c.op === 'refund')).toHaveLength(0);
        expect((await bookingOf(ref))?.status).toBe('confirmed');
    });

    it('a second call changes nothing and returns the same refund', async () => {
        const { ref } = await paidBooking();
        const first = await refundsService.startRefund({ bookingRef: ref, reason: 'buyer_cancel' });

        const again = await refundsService.startRefund({
            bookingRef: ref,
            reason: 'event_cancelled',
        });

        expect(again.created).toBe(false);
        expect(again.refund).toMatchObject({ reason: 'buyer_cancel', attempts: 1 });
        expect(again.refund?.idempotencyKey).toBe(first.refund?.idempotencyKey);
        expect((await refundOf(ref)).reason).toBe('buyer_cancel');
    });

    it('ten calls racing make one intent with one key', async () => {
        const { ref } = await paidBooking();

        const results = await Promise.all(
            Array.from({ length: 10 }, () =>
                refundsService.startRefund({ bookingRef: ref, reason: 'event_cancelled' }),
            ),
        );

        expect(results.filter((r) => r.created)).toHaveLength(1);
        expect(new Set(results.map((r) => r.refund?.idempotencyKey)).size).toBe(1);
        expect(await refundOf(ref)).toMatchObject({ attempts: 1, status: 'pending' });
    });

    it('works inside the caller transaction and rolls back with it', async () => {
        const { ref } = await paidBooking();

        await expect(
            withTransaction(async (session) => {
                await refundsService.startRefund(
                    { bookingRef: ref, reason: 'buyer_cancel' },
                    session,
                );
                throw new Error('the cancel failed after the intent');
            }),
        ).rejects.toThrow();

        expect(await refundOf(ref)).toEqual({});
    });

    it('an unknown booking is RefundNotFoundError', async () => {
        await expect(
            refundsService.startRefund({ bookingRef: 'HHB-000000-0000', reason: 'buyer_cancel' }),
        ).rejects.toBeInstanceOf(RefundNotFoundError);
    });

    it('keeps the refund inside the booking: no refund collection exists', async () => {
        const { ref } = await paidBooking();
        await refundsService.startRefund({ bookingRef: ref, reason: 'buyer_cancel' });

        const names = (await mongoose.connection.db?.listCollections().toArray())?.map(
            (c) => c.name,
        );

        expect(names).not.toContain('refunds');
        expect(names).not.toContain('refundAttempts');
    });

    it('a payment that is not succeeded takes no money: no intent (statechart rule 5)', async () => {
        const built = buildPaidBooking();
        built.payment.status = 'processing';
        for (const [name, doc] of [
            ['users', built.user],
            ['events', built.event],
            ['holds', built.hold],
            ['payments', built.payment],
            ['bookings', built.booking],
        ] as const) {
            await mongoose.connection.collection(name).insertOne({ ...doc });
        }

        const started = await refundsService.startRefund({
            bookingRef: built.booking.ref,
            reason: 'buyer_cancel',
        });

        expect(started).toEqual({ refund: null, created: false });
        expect(await refundOf(built.booking.ref)).toEqual({});
    });
});
