import { describe, expect, it } from 'vitest';
import { buildBooking } from '../../../tests/fixtures/index.js';
import {
    ADMIN_EVENTS_URLS,
    adminClient,
    createDraft,
    createPublished,
    fullBody,
    inDays,
    stored,
} from '../../events/tests/admin.helpers.js';
import { ADMIN_BOOKINGS_URLS } from '../rest/v1/adminPaths.js';
import { BookingCancelConflictError, bookingsService } from '../service/index.js';
import { waitForRefundSends } from '../../refunds/service/index.js';
import { useRefundKit } from '../../refunds/tests/refunds.helpers.js';
import {
    BOOKINGS_URLS,
    HOUR,
    bookingDocOf,
    paidOrder,
    postCancel,
    refundDocOf,
    setBookingStatus,
    setLiveEvent,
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

// EBS-105 (decision 1C): the cutoff follows the LIVE event. After a reschedule the buyer also gets
// 24 hours from the change, never past the new start.
describe('the cutoff after a reschedule (service, exact instants)', () => {
    const cancelAt = (order: Awaited<ReturnType<typeof paidOrder>>, at: Date) =>
        bookingsService.cancelMine(order.ref, order.buyer.userId, at);

    async function rescheduled(startsAfterHours: number) {
        const order = await paidOrder();
        const changedAt = new Date('2027-03-01T00:00:00.000Z');
        const startsAt = new Date(changedAt.getTime() + startsAfterHours * HOUR);
        await setLiveEvent(String(order.event._id), { startsAt, rescheduledAt: changedAt });
        return { order, changedAt, startsAt };
    }

    it('from 3 days to 10 hours ahead: cancelable until the new start, then 409', async () => {
        const { order, startsAt } = await rescheduled(10);

        await expect(cancelAt(order, new Date(startsAt.getTime()))).rejects.toMatchObject({
            clientCode: 'cancel_closed',
        });
        const done = await cancelAt(order, new Date(startsAt.getTime() - 1));
        await waitForRefundSends();

        expect(done.status).toBe('cancelled');
    });

    it('to 5 days ahead: the cutoff is the new start minus 24 hours', async () => {
        const { order, startsAt } = await rescheduled(120);
        const cutoff = startsAt.getTime() - 24 * HOUR;

        await expect(cancelAt(order, new Date(cutoff))).rejects.toMatchObject({
            clientCode: 'cancel_closed',
        });
        expect((await cancelAt(order, new Date(cutoff - 1))).status).toBe('cancelled');
        await waitForRefundSends();
    });

    it('from 30 hours to 40 hours: change + 24 hours wins over start - 24 hours', async () => {
        const { order, changedAt } = await rescheduled(40);
        const cutoff = changedAt.getTime() + 24 * HOUR;

        await expect(cancelAt(order, new Date(cutoff))).rejects.toMatchObject({
            clientCode: 'cancel_closed',
        });
        expect((await cancelAt(order, new Date(cutoff - 1))).status).toBe('cancelled');
        await waitForRefundSends();
    });

    it('is 409 after the start, and a 409 makes no refund', async () => {
        const { order, startsAt } = await rescheduled(10);

        await expect(cancelAt(order, new Date(startsAt.getTime() + HOUR))).rejects.toMatchObject({
            clientCode: 'cancel_closed',
            status: 409,
        });

        expect((await bookingDocOf(order.ref))?.refund).toBeUndefined();
        expect(await bookingDocOf(order.ref)).toMatchObject({ status: 'confirmed' });
    });

    it('uses the booking snapshot when the live event is gone', async () => {
        const snapshotStart = new Date('2027-03-01T12:00:00.000Z');
        const booking = buildBooking();
        booking.event.startsAt = snapshotStart;

        const deadlines = await bookingsService.cancelDeadlines([booking]);

        expect(deadlines(booking)).toEqual(new Date(snapshotStart.getTime() - 24 * HOUR));
    });
});

describe('an admin reschedule through the API (route)', () => {
    async function reschedule(
        order: Awaited<ReturnType<typeof paidOrder>>,
        startsInHours: number,
        admin?: Awaited<ReturnType<typeof adminClient>>,
    ) {
        admin ??= await adminClient();
        const startsAt = new Date(Date.now() + startsInHours * HOUR);
        const res = await admin
            .patch(ADMIN_EVENTS_URLS.byId(String(order.event._id)))
            .send({
                startsAt: startsAt.toISOString(),
                gatesAt: new Date(startsAt.getTime() - HOUR).toISOString(),
            })
            .expect(200);
        return { startsAt, res };
    }

    it('to 10 hours ahead: the booking shows cancelUntil = the new start, and the cancel works once', async () => {
        const order = await paidOrder();
        const { startsAt, res } = await reschedule(order, 10);

        const detail = await order.buyer.client.get(BOOKINGS_URLS.byId(order.ref)).expect(200);
        const booking = (detail.body as { booking: Record<string, unknown> }).booking;
        expect(booking.cancelUntil).toBe(startsAt.toISOString());
        expect(booking.cancellable).toBe(true);
        // the frozen copy of the start is unchanged
        expect((booking.event as { startsAt: string }).startsAt).not.toBe(startsAt.toISOString());

        const cancelled = await postCancel(order.buyer.client, order.ref).expect(200);
        await waitForRefundSends();

        expect((cancelled.body as { booking: { status: string } }).booking.status).toBe(
            'cancelled',
        );
        expect(JSON.stringify(res.body)).not.toContain('rescheduledAt');
        // exactly one refund for the captured amount
        expect(await refundDocOf(order.ref)).toMatchObject({
            reason: 'buyer_cancel',
            amountCentavos: order.totalCentavos,
        });
    });

    it('list and admin detail show the same cancelUntil as the cancel enforces', async () => {
        const order = await paidOrder();
        const admin = await adminClient();
        const { startsAt } = await reschedule(order, 10, admin);

        const list = await order.buyer.client.get(BOOKINGS_URLS.list).expect(200);
        const row = (list.body as { bookings: { ref: string; cancelUntil: string }[] }).bookings[0];
        const adminView = await admin.get(ADMIN_BOOKINGS_URLS.byId(order.ref)).expect(200);

        expect(row?.cancelUntil).toBe(startsAt.toISOString());
        expect((adminView.body as { booking: { cancelUntil: string } }).booking.cancelUntil).toBe(
            startsAt.toISOString(),
        );
    });

    it('an event 20 hours away that was never rescheduled: 409 cancel_closed, cancellable false', async () => {
        const order = await paidOrder();
        await setStartsAt(order.ref, new Date(Date.now() + 20 * HOUR));

        const detail = await order.buyer.client.get(BOOKINGS_URLS.byId(order.ref)).expect(200);
        expect((detail.body as { booking: { cancellable: boolean } }).booking.cancellable).toBe(
            false,
        );
        const res = await postCancel(order.buyer.client, order.ref).expect(409);

        expect(res.body).toEqual(CLOSED);
        expect((await bookingDocOf(order.ref))?.refund).toBeUndefined();
    });

    it('does not set the private time for a draft, or when the same start is sent back', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin, fullBody());
        const draftId = String(draft.id);
        await admin
            .patch(ADMIN_EVENTS_URLS.byId(draftId))
            .send({ startsAt: inDays(40).toISOString(), gatesAt: inDays(39).toISOString() })
            .expect(200);
        expect(await stored(draftId)).not.toHaveProperty('rescheduledAt');

        const live = await createPublished(admin);
        const liveId = String(live.id);
        await admin
            .patch(ADMIN_EVENTS_URLS.byId(liveId))
            .send({ startsAt: live.startsAt, title: 'Renamed' })
            .expect(200);
        expect(await stored(liveId)).not.toHaveProperty('rescheduledAt');

        await admin
            .patch(ADMIN_EVENTS_URLS.byId(liveId))
            .send({ startsAt: inDays(50).toISOString(), gatesAt: inDays(49).toISOString() })
            .expect(200);
        expect(await stored(liveId)).toHaveProperty('rescheduledAt');
        const publicRead = await admin.get(`/api/v1/events/${liveId}`);
        const adminRead = await admin.get(ADMIN_EVENTS_URLS.byId(liveId)).expect(200);
        expect(JSON.stringify(publicRead.body)).not.toContain('rescheduledAt');
        expect(JSON.stringify(adminRead.body)).not.toContain('rescheduledAt');
    });
});
