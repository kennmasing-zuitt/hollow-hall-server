import mongoose from 'mongoose';
import type { SessionClient } from '../../../tests/sessionClient.js';
import { ADMIN_EVENTS_URLS } from '../../events/tests/admin.helpers.js';
import { holdBuyer, insertHoldEvent } from '../../holds/tests/holdRoutes.helpers.js';
import { paidOrder, type PaidOrder } from './cancel.helpers.js';

export { ADMIN_EVENTS_URLS };

// A card payment that stays `processing` until the test decides its outcome (fake provider)
export const PENDING_CARD = { method: 'card', token: 'tok_test_pending_1' };

// POST /admin/events/:id/cancel
export const postEventCancel = (
    client: SessionClient,
    eventId: unknown,
): ReturnType<SessionClient['post']> => client.post(ADMIN_EVENTS_URLS.cancel(String(eventId)));

export interface EventCancelBody {
    event: {
        id: string;
        status: string;
        pick: boolean;
        refunded: boolean;
        refundedCount: number;
        bookingCount: number;
        [key: string]: unknown;
    };
    refundedCount: number;
}

export const eventDocOf = (id: unknown): Promise<Record<string, unknown> | null> =>
    mongoose.connection
        .collection('events')
        .findOne({ _id: new mongoose.Types.ObjectId(String(id)) });

export const holdDocsOf = (eventId: unknown): Promise<Record<string, unknown>[]> =>
    mongoose.connection
        .collection('holds')
        .find({ eventId: new mongoose.Types.ObjectId(String(eventId)) })
        .toArray();

export const bookingDocsOf = (eventId: unknown): Promise<Record<string, unknown>[]> =>
    mongoose.connection
        .collection('bookings')
        .find({ 'event.id': new mongoose.Types.ObjectId(String(eventId)) })
        .sort({ createdAt: 1 })
        .toArray();

// `n` paid orders (2 general admission tickets each) by `n` different buyers, on one new event
// that is the pick of the week
export async function paidOrdersOnOneEvent(n: number): Promise<PaidOrder[]> {
    const event = await insertHoldEvent({ pick: true });
    const orders: PaidOrder[] = [];
    for (let i = 0; i < n; i += 1) {
        orders.push(await paidOrder([{ tierId: 'ga', qty: 2 }], await holdBuyer(), event));
    }
    return orders;
}
