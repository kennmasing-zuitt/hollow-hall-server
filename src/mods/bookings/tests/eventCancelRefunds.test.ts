import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminClient } from '../../events/tests/admin.helpers.js';
import { expectConserved, tierCounts } from '../../holds/tests/holds.helpers.js';
import { createdHold, holdBuyer, single } from '../../holds/tests/holdRoutes.helpers.js';
import { paymentsService } from '../../payments/service/index.js';
import { checkout, startPay } from '../../payments/tests/payments.helpers.js';
import { refundsService, waitForRefundSends } from '../../refunds/service/index.js';
import { useRefundKit } from '../../refunds/tests/refunds.helpers.js';
import { ADMIN_EVENTS_URLS } from '../../events/tests/admin.helpers.js';
import {
    PENDING_CARD,
    bookingDocsOf,
    holdDocsOf,
    paidOrdersOnOneEvent,
    postEventCancel,
    type EventCancelBody,
} from './eventCancel.helpers.js';

const kit = useRefundKit();

afterEach(() => {
    vi.restoreAllMocks();
});

describe('event cancel: holds, bookings and refunds (AC3)', () => {
    it('ends the active holds once, cancels every confirmed booking with an event_cancelled refund, and returns the stock', async () => {
        const orders = await paidOrdersOnOneEvent(3);
        const event = orders[0]!.event;
        const eventId = event._id as mongoose.Types.ObjectId;
        const holder = await holdBuyer();
        const held = await createdHold(holder.client, single(event, 'vip', 3));
        // the same buyer's paid hold stays `paid`: its booking exists
        expect((await tierCounts(eventId)).ga).toMatchObject({ sold: 6, remaining: 94 });
        const admin = await adminClient();

        const res = await postEventCancel(admin, event._id).expect(200);
        await waitForRefundSends();

        const body = res.body as EventCancelBody;
        expect(body.refundedCount).toBe(3);
        expect(body.event).toMatchObject({ status: 'cancelled', pick: false, refundedCount: 3 });
        const bookings = await bookingDocsOf(event._id);
        expect(bookings).toHaveLength(3);
        for (const booking of bookings) {
            expect(booking).toMatchObject({
                status: 'cancelled',
                refund: { status: 'refunded', reason: 'event_cancelled', attempts: 1 },
            });
        }
        // one provider refund per booking, each with its own key
        expect(kit.fake.refunds).toHaveLength(3);
        const keys = bookings.map((b) => (b.refund as { idempotencyKey: string }).idempotencyKey);
        expect(new Set(keys).size).toBe(3);
        // the hold nobody paid is released, the paid ones stay `paid`
        const holds = await holdDocsOf(event._id);
        expect(holds.find((h) => String(h._id) === held.id)?.status).toBe('released');
        expect(holds.filter((h) => h.status === 'paid')).toHaveLength(3);
        expect(await tierCounts(eventId)).toMatchObject({
            ga: { quantity: 100, sold: 0, remaining: 100 },
            vip: { sold: 0, remaining: 50 },
        });
        await expectConserved(eventId);
        // the admin read agrees: refunded once every refund is confirmed
        const read = await admin.get(ADMIN_EVENTS_URLS.byId(String(event._id))).expect(200);
        expect((read.body as EventCancelBody).event).toMatchObject({
            status: 'cancelled',
            refunded: true,
            refundedCount: 3,
            bookingCount: 0,
        });
    });

    it('leaves a hold with a payment in progress alone (the lease), and its stock stays held', async () => {
        const c = await checkout(2);
        await startPay(c.buyer.client, c.hold.id, PENDING_CARD).expect(201);
        const admin = await adminClient();

        await postEventCancel(admin, c.event._id).expect(200);

        const [hold] = await holdDocsOf(c.event._id);
        expect(hold?.status).toBe('active');
        expect((await tierCounts(c.event._id as mongoose.Types.ObjectId)).ga).toMatchObject({
            sold: 0,
            remaining: 98,
        });
        await expectConserved(c.event._id as mongoose.Types.ObjectId);
    });

    it('never calls the provider while a transaction is open', async () => {
        const orders = await paidOrdersOnOneEvent(3);
        let open = 0;
        const original = mongoose.connection.transaction.bind(mongoose.connection);
        vi.spyOn(mongoose.connection, 'transaction').mockImplementation(((
            fn: unknown,
            options: unknown,
        ) => {
            open += 1;
            return (original as (f: unknown, o: unknown) => Promise<unknown>)(fn, options).finally(
                () => {
                    open -= 1;
                },
            );
        }) as never);
        const openAtSend: number[] = [];
        const send = paymentsService.sendProviderRefund.bind(paymentsService);
        vi.spyOn(paymentsService, 'sendProviderRefund').mockImplementation((input) => {
            openAtSend.push(open);
            return send(input);
        });
        const admin = await adminClient();

        await postEventCancel(admin, orders[0]!.event._id).expect(200);
        await waitForRefundSends();

        expect(openAtSend).toHaveLength(3);
        expect(openAtSend.every((n) => n === 0)).toBe(true);
    });
});

describe('refundedCount means refunds STARTED, not provider-confirmed (AC5, decision 4A)', () => {
    it('provider down: 200 with refundedCount N, refunds pending, refunded false; after reconcile it is true', async () => {
        const orders = await paidOrdersOnOneEvent(3);
        const event = orders[0]!.event;
        kit.fake.failNextCalls('refund', 3);
        const admin = await adminClient();

        const res = await postEventCancel(admin, event._id).expect(200);
        await waitForRefundSends();

        const body = res.body as EventCancelBody;
        expect(body.refundedCount).toBe(3);
        expect(body.event.refunded).toBe(false);
        for (const booking of await bookingDocsOf(event._id)) {
            expect(booking).toMatchObject({
                status: 'cancelled',
                refund: { status: 'pending', reason: 'event_cancelled', attempts: 1 },
            });
        }
        expect(kit.fake.refunds).toHaveLength(0);
        const during = await admin.get(ADMIN_EVENTS_URLS.byId(String(event._id))).expect(200);
        expect((during.body as EventCancelBody).event).toMatchObject({
            refunded: false,
            refundedCount: 3,
        });

        const run = await refundsService.reconcile({ staleAfterMs: -1_000 });

        expect(run).toMatchObject({ scanned: 3, settled: 3 });
        expect(kit.fake.refunds).toHaveLength(3);
        const after = await admin.get(ADMIN_EVENTS_URLS.byId(String(event._id))).expect(200);
        expect((after.body as EventCancelBody).event).toMatchObject({
            refunded: true,
            refundedCount: 3,
        });
    });

    it('a refund the provider refuses ends `failed`: refundedCount still counts it, refunded stays false', async () => {
        const orders = await paidOrdersOnOneEvent(2);
        kit.fake.failNextRefund(1);
        const admin = await adminClient();

        const res = await postEventCancel(admin, orders[0]!.event._id).expect(200);
        await waitForRefundSends();

        expect((res.body as EventCancelBody).refundedCount).toBe(2);
        const read = await admin
            .get(ADMIN_EVENTS_URLS.byId(String(orders[0]!.event._id)))
            .expect(200);
        expect((read.body as EventCancelBody).event).toMatchObject({
            refundedCount: 2,
            refunded: false,
        });
    });
});
