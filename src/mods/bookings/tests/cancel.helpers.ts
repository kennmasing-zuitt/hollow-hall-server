import mongoose from 'mongoose';
import type { EventDoc } from '../../../tests/fixtures/index.js';
import type { SessionClient } from '../../../tests/sessionClient.js';
import {
    createdHold,
    holdBuyer,
    insertHoldEvent,
    withLines,
    type HoldBuyer,
} from '../../holds/tests/holdRoutes.helpers.js';
import {
    paymentOfBody,
    readPayment,
    startedPayment,
    waitForMail,
} from '../../payments/tests/payments.helpers.js';
import { BOOKINGS_URLS } from '../rest/v1/paths.js';
import { HOUR } from './bookingReads.helpers.js';

export { HOUR };
export { BOOKINGS_URLS };

export interface PaidOrder {
    event: EventDoc;
    buyer: HoldBuyer;
    holdId: string;
    ref: string;
    // Whole centavos the buyer paid
    totalCentavos: number;
}

export interface OrderLine {
    tierId: string;
    qty: number;
}

// A confirmed booking made the way a buyer makes it: hold, card payment through the fake provider,
// booking confirmation. The default order is 2 general admission tickets on a new event; pass
// `existing` for another buyer's order on the same event.
export async function paidOrder(
    lines: OrderLine[] = [{ tierId: 'ga', qty: 2 }],
    buyer?: HoldBuyer,
    existing?: EventDoc,
): Promise<PaidOrder> {
    const event = existing ?? (await insertHoldEvent());
    const who = buyer ?? (await holdBuyer());
    const hold = await createdHold(who.client, withLines(event, lines));
    const payment = await startedPayment({ buyer: who, hold });
    const paid = paymentOfBody(await readPayment(who.client, payment.id).expect(200));
    await waitForMail();
    if (!paid.bookingRef) throw new Error('The payment made no booking');
    return {
        event,
        buyer: who,
        holdId: hold.id,
        ref: paid.bookingRef,
        totalCentavos: Math.round(hold.total * 100),
    };
}

export const MIXED_LINES: OrderLine[] = [
    { tierId: 'ga', qty: 2 },
    { tierId: 'vip', qty: 1 },
];

// POST /bookings/:id/cancel. The body is whatever the test sends (it must change nothing).
export const postCancel = (
    client: SessionClient,
    ref: string,
    body: object = {},
): ReturnType<SessionClient['post']> => client.post(BOOKINGS_URLS.cancel(ref)).send(body);

export interface CancelBody {
    booking: {
        ref: string;
        status: string;
        cancelledAt: string | null;
        cancellable: boolean;
        total: number;
        qrCode?: string;
        refund: { status: string; amount: number; reason: string; attempts: number } | null;
        [key: string]: unknown;
    };
}

export const bookingDocOf = (ref: string): Promise<Record<string, unknown> | null> =>
    mongoose.connection.collection('bookings').findOne({ ref });

export const refundDocOf = async (ref: string): Promise<Record<string, unknown> | undefined> =>
    ((await bookingDocOf(ref))?.refund ?? undefined) as Record<string, unknown> | undefined;

// The snapshot fields a cancel must leave alone (the cancel itself writes status, cancelledAt,
// refund and the automatic updatedAt)
export async function frozenOf(ref: string): Promise<Record<string, unknown>> {
    const doc = (await bookingDocOf(ref)) ?? {};
    const { status: _s, cancelledAt: _c, refund: _r, updatedAt: _u, ...rest } = doc;
    return rest;
}

// Sets the start on the booking's frozen copy AND on the live event: the cancel window follows the
// live event (EBS-105), the frozen copy is what the booking shows.
export const setStartsAt = async (ref: string, startsAt: Date): Promise<void> => {
    const booking = await bookingDocOf(ref);
    await mongoose.connection
        .collection('bookings')
        .updateOne({ ref }, { $set: { 'event.startsAt': startsAt } });
    await setLiveEvent(String((booking?.event as { id: unknown }).id), { startsAt });
};

// Writes fields on the live event of a booking (not its frozen copy)
export const setLiveEvent = (eventId: string, set: Record<string, unknown>): Promise<unknown> =>
    mongoose.connection
        .collection('events')
        .updateOne({ _id: new mongoose.Types.ObjectId(eventId) }, { $set: set });

export const setBookingStatus = (ref: string, status: string): Promise<unknown> =>
    mongoose.connection.collection('bookings').updateOne({ ref }, { $set: { status } });
