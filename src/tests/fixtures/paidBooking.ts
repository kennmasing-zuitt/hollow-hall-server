import mongoose from 'mongoose';
import { buildBooking, buildRefund, type BookingDoc } from './booking.js';
import { buildEvent, buildTier, type EventDoc } from './event.js';
import { buildHold, type HoldDoc } from './hold.js';
import { buildPayment, type PaymentDoc } from './payment.js';
import { buildUser, type UserDoc } from './user.js';

export interface PaidBooking {
    user: UserDoc;
    event: EventDoc;
    hold: HoldDoc;
    payment: PaymentDoc;
    booking: BookingDoc;
}

// A finished purchase with every record agreeing: an event whose tier gave up `qty` tickets
// (sold = qty, remaining = quantity - qty), a paid hold, a succeeded payment and a confirmed
// booking that points at both. Statechart rule 1 holds: remaining + held + sold = quantity,
// with nothing held, because a paid hold holds no stock. Pass `cancelled: true` for a cancelled
// booking with a pending full refund (the refund needs the succeeded payment).
export function buildPaidBooking({
    qty = 2,
    tierQuantity = 100,
    cancelled = false,
}: { qty?: number; tierQuantity?: number; cancelled?: boolean } = {}): PaidBooking {
    const user = buildUser();
    const tier = buildTier({ quantity: tierQuantity, sold: qty });
    const event = buildEvent({ tiers: [tier] });
    const line = {
        tierId: tier.id,
        name: tier.name,
        qty,
        unitPriceCentavos: tier.priceCentavos as number,
        inclusions: tier.inclusions,
    };
    const hold = buildHold({
        userId: user._id,
        eventId: event._id,
        status: 'paid',
        items: [line],
    });
    const paidAt = new Date();
    const payment = buildPayment({
        holdId: hold._id,
        userId: user._id,
        status: 'succeeded',
        amountCentavos: hold.totalCentavos,
        verifiedAt: paidAt,
    });
    const booking = buildBooking({
        userId: user._id,
        holdId: hold._id,
        paymentId: payment._id,
        event: {
            id: event._id,
            title: event.title,
            acts: event.acts,
            startsAt: event.startsAt,
            doorsAt: event.gatesAt,
            venue: event.venue,
        },
        items: [{ ...line, type: 'ga' }],
        name: `${user.firstName} ${user.lastName}`,
        email: user.email,
        payment: { method: payment.method, ref: payment.ref, verifiedAt: paidAt },
        confirmationEmail: { status: 'sent', sentAt: paidAt, toEmail: user.email },
        ...(cancelled
            ? { status: 'cancelled' as const, cancelledAt: paidAt, refund: buildRefund(payment) }
            : {}),
    });
    payment.bookingRef = booking.ref;
    return { user, event, hold, payment, booking };
}

// Same, written to the database (the native collections, with the ERD collection names).
export async function seedPaidBooking(
    options: Parameters<typeof buildPaidBooking>[0] = {},
): Promise<PaidBooking> {
    const seeded = buildPaidBooking(options);
    const insert = (name: string, doc: object): Promise<unknown> =>
        mongoose.connection.collection(name).insertOne({ ...doc });
    await insert('users', seeded.user);
    await insert('events', seeded.event);
    await insert('holds', seeded.hold);
    await insert('payments', seeded.payment);
    await insert('bookings', seeded.booking);
    return seeded;
}
