import type { Types } from 'mongoose';
import { allocateRef } from '../../../core/db/counters/allocateRef.js';
import type { Session } from '../../../core/db/withTransaction.js';
import { eventsService } from '../../events/service/index.js';
import { holdsService } from '../../holds/service/index.js';
import type { BookingRecord } from '../db/booking.types.js';
import { bookingsRepository } from '../db/repository/index.js';
import type { PaymentSummary } from './convertHold.js';

export interface LatePaymentInput {
    holdId: Types.ObjectId | string;
    paymentId: Types.ObjectId;
    payment: PaymentSummary;
    // What the provider took, in centavos: the refund is for this amount
    amountCentavos: number;
}

// Statechart rule 4 (MoneyIsAccounted): the provider took money for a hold that can no longer
// become a booking (it ended, or the amount did not match). Nothing is sold and no ticket is made:
// the record is a booking in status `failed` with no QR code and no e-mail, and a refund intent
// (`pending`, reason `late_payment`). Sending the refund to the provider and retrying it is
// EBS-65. It has an HHB reference like any booking and it runs in the caller's transaction.
export async function recordLatePayment(
    input: LatePaymentInput,
    session: Session,
    now: Date = new Date(),
): Promise<BookingRecord> {
    const hold = await holdsService.findHoldById(input.holdId, session);
    if (!hold) throw new Error(`Hold ${String(input.holdId)} not found for a late payment`);
    const { event, tierTypes } = await eventsService.bookingSnapshot(hold.eventId, session);
    const ref = await allocateRef('HHB', session, now);
    const items = hold.items.map((line) => ({
        tierId: line.tierId,
        name: line.name,
        // The event may have changed since: a line whose tier is gone is kept as general admission
        type: tierTypes.get(line.tierId) ?? ('ga' as const),
        qty: line.qty,
        unitPriceCentavos: line.unitPriceCentavos,
        inclusions: [...line.inclusions],
    }));
    return bookingsRepository.insertBooking(
        {
            ref,
            userId: hold.userId,
            holdId: hold._id,
            paymentId: input.paymentId,
            status: 'failed',
            event,
            items,
            qty: hold.qty,
            totalCentavos: hold.totalCentavos,
            currency: hold.currency,
            name: hold.purchaser.name,
            email: hold.purchaser.email,
            payment: input.payment,
            refund: {
                status: 'pending',
                amountCentavos: input.amountCentavos,
                reason: 'late_payment',
                updatedAt: now,
                attempts: 0,
                paymentId: input.paymentId,
                idempotencyKey: `refund-${input.payment.ref}`,
            },
        },
        session,
    );
}
