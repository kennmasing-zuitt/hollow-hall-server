import type { Types } from 'mongoose';
import { allocateRef } from '../../../core/db/counters/allocateRef.js';
import type { Session } from '../../../core/db/withTransaction.js';
import { eventsService } from '../../events/service/index.js';
import { holdsService } from '../../holds/service/index.js';
import { PAYMENT_METHODS } from '../db/booking.model.js';
import type { BookingRecord } from '../db/booking.types.js';
import { bookingsRepository } from '../db/repository/index.js';
import { makeQrSecret } from './qrSecret.js';

export interface PaymentSummary {
    method: (typeof PAYMENT_METHODS)[number];
    ref: string;
    statementDescriptor?: string;
    verifiedAt: Date;
}

export interface ConvertHoldInput {
    holdId: Types.ObjectId | string;
    paymentId: Types.ObjectId;
    payment: PaymentSummary;
}

// Statechart rule 3 (PaidMeansConfirmedOnce): a hold becomes paid if and only if one confirmed
// booking exists for it. Everything below runs in the caller's transaction (EBS-63 opens it
// after the provider said "succeeded", and never calls the provider inside it):
//   1. the hold moves active -> paid (conditional; not active -> HoldNotActiveError, nothing is
//      written, and the caller records a refund intent for the late payment, rule 4)
//   2. the event is read, to freeze its snapshot, and the tickets move held -> sold
//   3. the booking reference comes from the counter, in this same transaction
//   4. the confirmed booking is inserted with every tier line, the private QR code, and a
//      confirmation e-mail that is `queued` (the e-mail itself is sent after commit)
// Any failure aborts the whole transaction: no hold status, stock, counter or booking is kept.
export async function convertHold(
    input: ConvertHoldInput,
    session: Session,
    now: Date = new Date(),
): Promise<BookingRecord> {
    const hold = await holdsService.markPaid(input.holdId, session);
    const { event, tierTypes } = await eventsService.bookingSnapshot(hold.eventId, session);
    await eventsService.commitStock(hold.eventId, hold.items, session);
    const ref = await allocateRef('HHB', session, now);

    const items = hold.items.map((line) => {
        const type = tierTypes.get(line.tierId);
        if (!type) throw new Error(`Tier ${line.tierId} cannot be sold on a booking`);
        return {
            tierId: line.tierId,
            name: line.name,
            type,
            qty: line.qty,
            unitPriceCentavos: line.unitPriceCentavos,
            inclusions: [...line.inclusions],
        };
    });

    return bookingsRepository.insertBooking(
        {
            ref,
            userId: hold.userId,
            holdId: hold._id,
            paymentId: input.paymentId,
            status: 'confirmed',
            event,
            items,
            qty: hold.qty,
            totalCentavos: hold.totalCentavos,
            currency: hold.currency,
            name: hold.purchaser.name,
            email: hold.purchaser.email,
            payment: input.payment,
            qrSecret: makeQrSecret(),
            confirmationEmail: { status: 'queued', sentAt: null, toEmail: hold.purchaser.email },
            confirmedAt: now,
        },
        session,
    );
}
