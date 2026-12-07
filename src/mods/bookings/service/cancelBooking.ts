import type { Types } from 'mongoose';
import { withTransaction, type Session } from '../../../core/db/withTransaction.js';
import { NotFoundError } from '../../../shared/errors/AppError.js';
import { eventsService } from '../../events/service/index.js';
import { refundsService } from '../../refunds/service/index.js';
import { REFUND_REASONS } from '../db/booking.model.js';
import type { BookingWithSecret } from '../db/booking.types.js';
import { bookingsRepository } from '../db/repository/index.js';
import { CANCEL_CUTOFF_MS } from './cancelCutoff.js';
import { BookingCancelConflictError } from './errors.js';

// TODO(EBS-66): the cutoff uses the booking's frozen `event.startsAt` (what `cancelUntil` shows the
// buyer). Kenneth decides whether a rescheduled event moves it.

export interface CancelBookingOptions {
    // The buyer's id for a customer cancel; left out when the event is cancelled (EBS-67)
    userId?: Types.ObjectId | string;
    reason: (typeof REFUND_REASONS)[number];
}

export interface CancelledBooking {
    // The booking as it is at commit (status `cancelled`, refund `pending`)
    booking: BookingWithSecret;
    // true when this call recorded the refund intent (the caller sends it after commit)
    refundCreated: boolean;
}

// The shared release transition for both cancel flows (buyer now, event cancel in EBS-67). It runs
// in the caller's transaction and does three writes that commit or abort together:
//   1. the booking moves confirmed -> cancelled (conditional: a lost race or a repeat matches
//      nothing and answers 409 not_cancellable)
//   2. the sold tickets go back to `remaining` (never below 0 sold: statechart rules 1 and 2)
//   3. the refund intent is recorded for the whole captured amount (rules 4 and 5); no provider
//      call is made here
// The hold stays `paid`: its booking exists (statechart rule 3).
export async function cancelBookingTx(
    ref: string,
    options: CancelBookingOptions,
    session: Session,
    now: Date = new Date(),
): Promise<CancelledBooking> {
    const owner = options.userId ?? null;
    if (!(await bookingsRepository.cancelConfirmed(ref, owner, now, session))) {
        throw new BookingCancelConflictError('not_cancellable');
    }
    const booking = await bookingsRepository.findByRef(ref, session);
    if (!booking) throw new Error(`Booking ${ref} vanished while it was cancelled`);
    await eventsService.releaseSoldStock(booking.event.id, booking.items, session);
    const started = await refundsService.startRefund(
        { bookingRef: ref, reason: options.reason },
        session,
        now,
    );
    const cancelled = await bookingsRepository.findOwnedByRefWithSecret(
        ref,
        booking.userId,
        session,
    );
    if (!cancelled) throw new Error(`Booking ${ref} vanished while it was cancelled`);
    return { booking: cancelled, refundCreated: started.created };
}

// The buyer cancels their whole booking (POST /bookings/:id/cancel). The owner is part of every
// query, so another user's booking is the same 404 as one that does not exist. The refund is sent
// to the provider after the commit and never inside the transaction; an outage leaves it `pending`
// for the refund timer, and never undoes the cancel.
export async function cancelMine(
    ref: string,
    userId: Types.ObjectId | string,
    now: Date = new Date(),
): Promise<BookingWithSecret> {
    const current = await bookingsRepository.findOwnedByRefWithSecret(ref, userId);
    if (!current) throw new NotFoundError('Booking not found.');
    if (current.status !== 'confirmed') throw new BookingCancelConflictError('not_cancellable');
    if (now.getTime() >= current.event.startsAt.getTime() - CANCEL_CUTOFF_MS) {
        throw new BookingCancelConflictError('cancel_closed');
    }

    const { booking, refundCreated } = await withTransaction((session) =>
        cancelBookingTx(ref, { userId, reason: 'buyer_cancel' }, session, now),
    );
    if (refundCreated) refundsService.trackSend(ref);
    return booking;
}
