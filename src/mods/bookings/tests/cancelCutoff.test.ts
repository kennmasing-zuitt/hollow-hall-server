import { describe, expect, it } from 'vitest';
import { BookingCancelConflictError, bookingsService } from '../service/index.js';
import { waitForRefundSends } from '../../refunds/service/index.js';
import { useRefundKit } from '../../refunds/tests/refunds.helpers.js';
import {
    HOUR,
    bookingDocOf,
    paidOrder,
    postCancel,
    setBookingStatus,
    setStartsAt,
} from './cancel.helpers.js';

useRefundKit();
const CLOSED = {
    code: 'cancel_closed',
    message: 'Cancel is not available. The event starts in 24 hours or less.',
};

describe('the 24 hour cutoff (service, exact instants)', () => {
    it('allows a cancel 1 ms before startsAt - 24 h', async () => {
        const order = await paidOrder();
        const startsAt = new Date('2027-03-01T12:00:00.000Z');
        await setStartsAt(order.ref, startsAt);

        const cancelled = await bookingsService.cancelMine(
            order.ref,
            order.buyer.userId,
            new Date(startsAt.getTime() - 24 * HOUR - 1),
        );
        await waitForRefundSends();

        expect(cancelled.status).toBe('cancelled');
    });

    it('refuses a cancel exactly at startsAt - 24 h, 1 ms after it, and after the start', async () => {
        const order = await paidOrder();
        const startsAt = new Date('2027-03-01T12:00:00.000Z');
        await setStartsAt(order.ref, startsAt);

        for (const at of [
            startsAt.getTime() - 24 * HOUR,
            startsAt.getTime() - 24 * HOUR + 1,
            startsAt.getTime() - HOUR,
            startsAt.getTime(),
            startsAt.getTime() + HOUR,
        ]) {
            await expect(
                bookingsService.cancelMine(order.ref, order.buyer.userId, new Date(at)),
            ).rejects.toMatchObject({ clientCode: 'cancel_closed', status: 409 });
        }
        expect(await bookingDocOf(order.ref)).toMatchObject({ status: 'confirmed' });
        expect((await bookingDocOf(order.ref))?.refund).toBeUndefined();
    });

    it('is the error class the route maps to 409 with the API message', () => {
        const error = new BookingCancelConflictError('cancel_closed');
        expect(error.message).toBe(CLOSED.message);
        expect(error.clientCode).toBe(CLOSED.code);
    });
});

describe('POST /bookings/:id/cancel cutoff and status (route)', () => {
    it('409 cancel_closed with the exact body when the event starts in 23 hours; nothing changes', async () => {
        const order = await paidOrder();
        await setStartsAt(order.ref, new Date(Date.now() + 23 * HOUR));

        const res = await postCancel(order.buyer.client, order.ref).expect(409);

        expect(res.body).toEqual(CLOSED);
        expect(await bookingDocOf(order.ref)).toMatchObject({ status: 'confirmed' });
    });

    it('409 cancel_closed after the event started', async () => {
        const order = await paidOrder();
        await setStartsAt(order.ref, new Date(Date.now() - HOUR));

        const res = await postCancel(order.buyer.client, order.ref).expect(409);

        expect(res.body).toEqual(CLOSED);
    });

    it('200 when the event starts in 25 hours', async () => {
        const order = await paidOrder();
        await setStartsAt(order.ref, new Date(Date.now() + 25 * HOUR));

        await postCancel(order.buyer.client, order.ref).expect(200);
        await waitForRefundSends();
    });

    it('409 not_cancellable for a pending, failed or already cancelled booking, with the API message', async () => {
        for (const status of ['pending', 'failed', 'cancelled'] as const) {
            const order = await paidOrder();
            await setBookingStatus(order.ref, status);

            const res = await postCancel(order.buyer.client, order.ref).expect(409);

            expect(res.body).toEqual({
                code: 'not_cancellable',
                message: 'This booking cannot be cancelled.',
            });
            expect((await bookingDocOf(order.ref))?.refund).toBeUndefined();
        }
    });

    it('a repeat of a cancel is 409 not_cancellable and changes nothing', async () => {
        const order = await paidOrder();
        await postCancel(order.buyer.client, order.ref).expect(200);
        await waitForRefundSends();
        const before = await bookingDocOf(order.ref);

        const res = await postCancel(order.buyer.client, order.ref).expect(409);
        await waitForRefundSends();

        expect(res.body).toMatchObject({ code: 'not_cancellable' });
        expect(await bookingDocOf(order.ref)).toEqual(before);
    });
});
