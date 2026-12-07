import { describe, expect, it } from 'vitest';
import { newId } from '../../../tests/fixtures/index.js';
import { sessionClient } from '../../../tests/sessionClient.js';
import { adminClient, app, customerClient } from '../../events/tests/admin.helpers.js';
import {
    holdBuyer,
    insertHoldEvent,
    postHold,
    single,
} from '../../holds/tests/holdRoutes.helpers.js';
import { useRefundKit } from '../../refunds/tests/refunds.helpers.js';
import { startPay, CARD, checkout } from '../../payments/tests/payments.helpers.js';
import { ADMIN_EVENTS_URLS } from '../../events/tests/admin.helpers.js';
import { paidOrder } from './cancel.helpers.js';
import {
    PENDING_CARD,
    eventDocOf,
    postEventCancel,
    type EventCancelBody,
} from './eventCancel.helpers.js';

useRefundKit();

describe('POST /admin/events/:id/cancel access (AC1)', () => {
    it('answers 401 to a signed-out browser with a CSRF token', async () => {
        const event = await insertHoldEvent();
        const anon = sessionClient(app);
        await anon.csrf();

        const res = await postEventCancel(anon, event._id).expect(401);

        expect(res.body).toEqual({ message: 'Sign in required.' });
        expect((await eventDocOf(event._id))?.status).toBe('on_sale');
    });

    it('answers 403 to a customer and to an administrator without the CSRF token, and changes nothing', async () => {
        const event = await insertHoldEvent();
        const customer = await customerClient();
        const customerRes = await postEventCancel(customer, event._id).expect(403);
        expect(customerRes.body).toEqual({ message: 'Administrators only.' });

        const admin = await adminClient();
        admin.token = undefined;
        const csrfRes = await postEventCancel(admin, event._id).expect(403);
        expect(csrfRes.body).toEqual({ message: 'Invalid CSRF token.' });

        expect((await eventDocOf(event._id))?.status).toBe('on_sale');
    });

    it('answers 404 { message } for an unknown id and for an id that is not an ObjectId', async () => {
        const admin = await adminClient();

        const unknown = await postEventCancel(admin, newId()).expect(404);
        const malformed = await postEventCancel(admin, 'not-an-id').expect(404);

        expect(unknown.body).toEqual({ message: 'Event not found.' });
        expect(malformed.body).toEqual({ message: 'Event not found.' });
    });

    it('cancels: status cancelled, pick cleared, { event, refundedCount }', async () => {
        const event = await insertHoldEvent({ pick: true });
        const admin = await adminClient();

        const res = await postEventCancel(admin, event._id).expect(200);

        const body = res.body as EventCancelBody;
        expect(body.refundedCount).toBe(0);
        expect(body.event).toMatchObject({
            id: String(event._id),
            status: 'cancelled',
            pick: false,
            refundedCount: 0,
            // nothing to refund: nothing is open
            refunded: true,
        });
        expect(await eventDocOf(event._id)).toMatchObject({ status: 'cancelled', pick: false });
        const pick = await admin.get(ADMIN_EVENTS_URLS.pick).expect(200);
        expect((pick.body as { event: unknown }).event ?? null).toBeNull();
    });

    it('a repeat is 409 "This event is already cancelled." and changes nothing', async () => {
        const event = await insertHoldEvent();
        const admin = await adminClient();
        await postEventCancel(admin, event._id).expect(200);
        const before = await eventDocOf(event._id);

        const res = await postEventCancel(admin, event._id).expect(409);

        expect(res.body).toEqual({ message: 'This event is already cancelled.' });
        expect(await eventDocOf(event._id)).toEqual(before);
    });

    it('works for the version 2 prefix too', async () => {
        const event = await insertHoldEvent();
        const admin = await adminClient();

        const res = await admin
            .post(`/api/v2/admin/events/${String(event._id)}/cancel`)
            .expect(200);

        expect((res.body as EventCancelBody).event.status).toBe('cancelled');
    });
});

describe('a cancelled event blocks holds, payments, publish and edits (AC1)', () => {
    it('no new hold, no change to a hold, no payment, no publish, no edit', async () => {
        const event = await insertHoldEvent();
        const buyer = await holdBuyer();
        const admin = await adminClient();
        // a leased hold: its payment is `processing`, so the cancel leaves it active
        const c = await checkout(1);
        await startPay(c.buyer.client, c.hold.id, PENDING_CARD).expect(201);
        await postEventCancel(admin, c.event._id).expect(200);
        await postEventCancel(admin, event._id).expect(200);

        const created = await postHold(buyer.client, single(event, 'ga', 1));
        expect([409, 410, 422]).toContain(created.status);
        const changed = await c.buyer.client.put(`/api/v1/holds/${c.hold.id}`).send({
            lines: [{ tierId: 'ga', qty: 2 }],
        });
        expect(changed.status).toBeGreaterThanOrEqual(400);
        expect(changed.status).toBeLessThan(500);

        // a hold made before the cancel, with no attempt yet: the cancel ended it, so 410
        const second = await checkout(1);
        await postEventCancel(admin, second.event._id).expect(200);
        const paid = await startPay(second.buyer.client, second.hold.id, CARD).expect(410);
        expect(paid.body).toEqual({ message: 'This hold has ended.' });

        await admin.post(ADMIN_EVENTS_URLS.publish(String(event._id))).expect(409);
        await admin
            .patch(ADMIN_EVENTS_URLS.byId(String(event._id)))
            .send({ title: 'New title' })
            .expect(409);
    });

    it('a payment cannot start on a hold whose event was cancelled directly (no drain yet)', async () => {
        const c = await checkout(1);
        const { default: mongoose } = await import('mongoose');
        await mongoose.connection
            .collection('events')
            .updateOne({ _id: c.event._id }, { $set: { status: 'cancelled' } });

        const res = await startPay(c.buyer.client, c.hold.id, CARD).expect(410);

        expect(res.body).toEqual({ message: 'This hold has ended.' });
    });

    it('a booking made before the cancel is still readable by its owner, as cancelled', async () => {
        const order = await paidOrder();
        const admin = await adminClient();

        await postEventCancel(admin, order.event._id).expect(200);

        const res = await order.buyer.client.get(`/api/v1/bookings/${order.ref}`).expect(200);
        expect((res.body as { booking: { status: string } }).booking.status).toBe('cancelled');
    });
});
