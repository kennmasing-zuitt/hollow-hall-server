import { withTransaction } from '../../../core/db/withTransaction.js';
import type { BookingRecord } from '../../bookings/db/booking.types.js';
import { bookingsService, type PaymentSummary } from '../../bookings/service/index.js';
import { eventsService } from '../../events/service/index.js';
import { holdsService } from '../../holds/service/index.js';
import type { PaymentRecord } from '../db/payment.types.js';
import { paymentsRepository } from '../db/repository/index.js';
import type { ProviderPayment } from '../provider/provider.types.js';
import { trackConfirmation } from './trackConfirmation.js';

export interface SettleResult {
    payment: PaymentRecord;
    // True when this call moved the payment out of `processing` (the others did nothing)
    won: boolean;
    // The confirmed booking, or the failed one that holds a late payment's refund intent
    booking?: BookingRecord;
}

const summaryOf = (
    payment: PaymentRecord,
    observed: ProviderPayment,
    now: Date,
): PaymentSummary => ({
    method: payment.method,
    ref: payment.ref,
    ...(observed.statementDescriptor ? { statementDescriptor: observed.statementDescriptor } : {}),
    verifiedAt: now,
});

// The ONLY way a payment reaches `succeeded` or `failed` (statechart: no timer edge, no client
// edge). `observed` is what the provider said in a read the service made itself (retrieve, cancel
// or findByKey); nothing from the request body or a redirect comes here. Each case is one short
// transaction, and none of them calls the provider:
//   still processing                    -> nothing
//   failed                              -> payment failed (no booking, no refund: nothing was taken, rule 5)
//   succeeded, amount and currency match, the hold is still active and unchanged
//                                       -> payment succeeded + hold paid + stock sold + confirmed booking (rule 3)
//   succeeded, hold ended or changed, or the event cancelled
//                                       -> payment succeeded + a failed booking with a refund intent (rule 4)
//   succeeded, amount or currency differ -> payment failed (amount_mismatch) + the same refund intent
// The conditional write from `processing` makes one of any number of competing settles win; only
// the winner sends the e-mail, after the commit.
export async function settleFromProvider(
    paymentId: string,
    observed: ProviderPayment,
    now: Date = new Date(),
): Promise<SettleResult> {
    const before = await paymentsRepository.findById(paymentId);
    if (!before) throw new Error(`Payment ${paymentId} not found`);
    // A repeat or out-of-order event for a payment that is already settled: remembered, never applied
    if (before.status !== 'processing') {
        await paymentsRepository.noteProviderEvent(before._id, observed.eventId);
        return { payment: before, won: false };
    }
    if (observed.status === 'processing') return { payment: before, won: false };
    // An answer about some other provider payment is not about this attempt
    if (before.providerPaymentId && before.providerPaymentId !== observed.id) {
        return { payment: before, won: false };
    }

    const verified =
        observed.amountCentavos === before.amountCentavos && observed.currency === before.currency;

    const result = await withTransaction(async (session): Promise<SettleResult> => {
        if (observed.status === 'failed') {
            const failed = await paymentsRepository.settlePayment(
                before._id,
                {
                    to: 'failed',
                    failureCode: observed.failureCode ?? 'payment_failed',
                    eventId: observed.eventId,
                    now,
                },
                session,
            );
            return failed ? { payment: failed, won: true } : { payment: before, won: false };
        }

        const settled = await paymentsRepository.settlePayment(
            before._id,
            verified
                ? { to: 'succeeded', verifiedAt: now, eventId: observed.eventId, now }
                : {
                      to: 'failed',
                      failureCode: 'amount_mismatch',
                      eventId: observed.eventId,
                      now,
                  },
            session,
        );
        if (!settled) return { payment: before, won: false };

        const hold = await holdsService.findHoldById(settled.holdId, session);
        // A hold of a cancelled event never becomes a booking (EBS-67): the money is refunded as a
        // late payment. The event is read in this transaction and the cancel writes the event
        // document, so a settle that races the cancel retries and sees the cancelled status.
        const bookable =
            verified &&
            hold?.status === 'active' &&
            hold.totalCentavos === settled.amountCentavos &&
            (await eventsService.isCancelled(hold.eventId, session)) === false;
        const booking = bookable
            ? await bookingsService.convertHold(
                  {
                      holdId: settled.holdId,
                      paymentId: settled._id,
                      payment: summaryOf(settled, observed, now),
                  },
                  session,
                  now,
              )
            : await bookingsService.recordLatePayment(
                  {
                      holdId: settled.holdId,
                      paymentId: settled._id,
                      payment: summaryOf(settled, observed, now),
                      amountCentavos: observed.amountCentavos,
                  },
                  session,
                  now,
              );
        await paymentsRepository.setBookingRef(settled._id, booking.ref, session);
        return { payment: { ...settled, bookingRef: booking.ref }, won: true, booking };
    });

    if (result.won && result.booking?.status === 'confirmed') trackConfirmation(result.booking);
    return result;
}

// Ends an attempt that never reached the provider (or that the provider does not know) as failed.
// Same conditional write, no booking, no refund.
export async function failProcessing(
    paymentId: string,
    failureCode: string,
    now: Date = new Date(),
): Promise<boolean> {
    const settled = await withTransaction((session) =>
        paymentsRepository.settlePayment(paymentId, { to: 'failed', failureCode, now }, session),
    );
    return settled !== null;
}
