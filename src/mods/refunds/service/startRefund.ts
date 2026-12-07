import type { ClientSession } from 'mongoose';
import { bookingsService } from '../../bookings/service/index.js';
import type { RefundRecord } from '../../bookings/db/booking.types.js';
import { REFUND_REASONS } from '../../bookings/db/booking.model.js';
import { paymentsService } from '../../payments/service/index.js';
import { RefundNotFoundError } from './errors.js';
import { refundKey } from './refundKey.js';

export type RefundReason = (typeof REFUND_REASONS)[number];

export interface StartRefundInput {
    bookingRef: string;
    reason: RefundReason;
}

export interface StartedRefund {
    // null when the payment took no money (nothing to give back, statechart rule 5)
    refund: RefundRecord | null;
    // false when the booking already had its refund: a repeat changes nothing
    created: boolean;
}

// The internal, idempotent start of a booking's refund, for the cancel flows (EBS-66, EBS-67). It
// records an intent and nothing else: no provider call (the caller may be inside a transaction;
// it passes that session). The amount is worked out here, from the payment: the whole captured
// amount, never a number from a request. The booking holds ONE refund object; this writes it
// only while none exists, so a second call, and any number of calls racing, leave one intent with
// one key. Sending it is the timer's job (or `trackRefundSend` after the caller committed).
export async function startRefund(
    input: StartRefundInput,
    session?: ClientSession,
    now: Date = new Date(),
): Promise<StartedRefund> {
    const booking = await bookingsService.findBooking(input.bookingRef, session);
    if (!booking) throw new RefundNotFoundError();
    if (booking.refund) return { refund: booking.refund, created: false };

    const captured = await paymentsService.capturedAmount(String(booking.paymentId), session);
    if (!captured) return { refund: null, created: false };

    const refund: RefundRecord = {
        status: 'pending',
        amountCentavos: captured,
        reason: input.reason,
        updatedAt: now,
        attempts: 1,
        idempotencyKey: refundKey(booking.payment.ref, 1),
        paymentId: booking.paymentId,
    };
    if (await bookingsService.setRefundIntent(booking.ref, refund, session)) {
        return { refund, created: true };
    }
    // Another caller wrote the intent between our read and our write
    const winner = await bookingsService.findBooking(booking.ref, session);
    return { refund: winner?.refund ?? null, created: false };
}
