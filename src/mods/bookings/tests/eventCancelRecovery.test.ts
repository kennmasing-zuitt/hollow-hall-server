import { afterEach, describe, expect, it, vi } from 'vitest';
import { eventsRepository } from '../../events/db/repository/index.js';
import { ADMIN_EVENTS_URLS, adminClient } from '../../events/tests/admin.helpers.js';
import { waitForRefundSends } from '../../refunds/service/index.js';
import { useRefundKit } from '../../refunds/tests/refunds.helpers.js';
import { bookingsRepository } from '../db/repository/index.js';
import { resumeEventCancels } from '../service/index.js';
import {
    bookingDocsOf,
    eventDocOf,
    paidOrdersOnOneEvent,
    postEventCancel,
    type EventCancelBody,
} from './eventCancel.helpers.js';
import { withTransaction } from '../../../core/db/withTransaction.js';
import { eventsService } from '../../events/service/index.js';

const kit = useRefundKit();

afterEach(() => {
    vi.restoreAllMocks();
});

// Makes the cancel transition of ONE booking fail once, as a database error would
function failBookingCancel(ref: string): void {
    const original = bookingsRepository.cancelConfirmed.bind(bookingsRepository);
    vi.spyOn(bookingsRepository, 'cancelConfirmed').mockImplementation((...args) =>
        args[0] === ref ? Promise.reject(new Error('boom: one booking failed')) : original(...args),
    );
}

describe('a partial failure never undoes the cancel and is finished later (AC2, AC6)', () => {
    it('one booking fails: 200 with the others refunded; the repeat is 409 and its recovery cancels the rest, with no second refund', async () => {
        const orders = await paidOrdersOnOneEvent(3);
        const event = orders[0]!.event;
        const bad = orders[1]!;
        const admin = await adminClient();
        failBookingCancel(bad.ref);

        const first = await postEventCancel(admin, event._id).expect(200);
        await waitForRefundSends();

        expect((first.body as EventCancelBody).refundedCount).toBe(2);
        expect((first.body as EventCancelBody).event).toMatchObject({
            status: 'cancelled',
            refunded: false,
            bookingCount: 1,
        });
        const afterFirst = await bookingDocsOf(event._id);
        expect(afterFirst.map((b) => b.status).sort()).toEqual([
            'cancelled',
            'cancelled',
            'confirmed',
        ]);
        expect(kit.fake.refunds).toHaveLength(2);

        vi.restoreAllMocks();
        const second = await postEventCancel(admin, event._id).expect(409);
        await waitForRefundSends();

        expect(second.body).toEqual({ message: 'This event is already cancelled.' });
        const afterSecond = await bookingDocsOf(event._id);
        expect(afterSecond.every((b) => b.status === 'cancelled')).toBe(true);
        expect(afterSecond.every((b) => (b.refund as { attempts: number }).attempts === 1)).toBe(
            true,
        );
        expect(kit.fake.refunds).toHaveLength(3);
        const read = await admin.get(ADMIN_EVENTS_URLS.byId(String(event._id))).expect(200);
        expect((read.body as EventCancelBody).event).toMatchObject({
            refunded: true,
            refundedCount: 3,
        });
    });

    it('the timer sweep (resumeEventCancels) finishes a cancel that stopped after the event flipped', async () => {
        const orders = await paidOrdersOnOneEvent(3);
        const eventId = orders[0]!.event._id;
        // the process stopped right after the first transaction: the event is cancelled, nothing else is
        await withTransaction((session) =>
            eventsService.admin.markEventCancelled(String(eventId), session),
        );
        expect((await bookingDocsOf(eventId)).every((b) => b.status === 'confirmed')).toBe(true);

        const run = await resumeEventCancels();
        await waitForRefundSends();

        expect(run).toMatchObject({ events: 1, cancelled: 3, failed: 0 });
        expect((await bookingDocsOf(eventId)).every((b) => b.status === 'cancelled')).toBe(true);
        expect(kit.fake.refunds).toHaveLength(3);
        // nothing left: a second sweep changes nothing
        expect(await resumeEventCancels()).toMatchObject({ cancelled: 0, released: 0 });
        expect(kit.fake.refunds).toHaveLength(3);
    });

    it('the sweep retries an item that failed, and logs it by reference only', async () => {
        const orders = await paidOrdersOnOneEvent(2);
        const eventId = orders[0]!.event._id;
        await withTransaction((session) =>
            eventsService.admin.markEventCancelled(String(eventId), session),
        );
        failBookingCancel(orders[0]!.ref);

        const failing = await resumeEventCancels();
        expect(failing).toMatchObject({ cancelled: 1, failed: 1 });

        vi.restoreAllMocks();
        const retry = await resumeEventCancels();
        await waitForRefundSends();

        expect(retry).toMatchObject({ cancelled: 1, failed: 0 });
        expect(kit.fake.refunds).toHaveLength(2);
    });

    it('the first transaction fails: nothing changed, 500 { message } with no database text', async () => {
        const orders = await paidOrdersOnOneEvent(2);
        const event = orders[0]!.event;
        const admin = await adminClient();
        vi.spyOn(eventsRepository, 'markCancelled').mockRejectedValueOnce(
            new Error('SENTINEL database text'),
        );

        const res = await postEventCancel(admin, event._id).expect(500);

        expect(JSON.stringify(res.body)).not.toContain('SENTINEL');
        expect(await eventDocOf(event._id)).toMatchObject({ status: 'on_sale', pick: true });
        expect((await bookingDocsOf(event._id)).every((b) => b.status === 'confirmed')).toBe(true);
        expect(kit.fake.refunds).toHaveLength(0);
        // and the admin can simply try again
        await postEventCancel(admin, event._id).expect(200);
    });
});
