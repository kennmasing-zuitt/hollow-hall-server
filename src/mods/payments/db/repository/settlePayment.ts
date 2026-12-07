import type { ClientSession, Types, UpdateQuery } from 'mongoose';
import { allowedFrom } from '../../../../shared/lifecycle/transitions.js';
import { MAX_PROVIDER_EVENT_IDS, PaymentModel } from '../payment.model.js';
import type { PaymentRecord, PaymentStatus } from '../payment.types.js';

export interface Settlement {
    to: 'succeeded' | 'failed';
    failureCode?: string;
    // Set only when the provider read was verified (amount, currency and id matched)
    verifiedAt?: Date;
    eventId?: string;
    now?: Date;
}

// The one way a payment leaves `processing`: a conditional write that matches only while the
// payment is in a status the table allows to move to `to`. Two competing settlers cannot both win;
// the loser gets null and must not do the winner's follow-up work. Returns the payment as it is
// now. The event id is kept (newest 20) for the audit trail.
export const settlePayment = async (
    id: Types.ObjectId | string,
    settlement: Settlement,
    session: ClientSession,
): Promise<PaymentRecord | null> => {
    const { to, failureCode, verifiedAt, eventId, now = new Date() } = settlement;
    const update: UpdateQuery<PaymentRecord> = {
        $set: {
            status: to,
            updatedAt: now,
            ...(failureCode ? { failureCode } : {}),
            ...(verifiedAt ? { verifiedAt } : {}),
        },
    };
    if (eventId) {
        update.$push = { providerEventIds: { $each: [eventId], $slice: -MAX_PROVIDER_EVENT_IDS } };
    }
    return PaymentModel.findOneAndUpdate(
        { _id: id, status: { $in: allowedFrom('payment', to) as PaymentStatus[] } },
        update,
        { returnDocument: 'after', session, timestamps: false },
    ).lean<PaymentRecord>();
};

// A provider event that arrives after the payment is settled (a repeat, or an out-of-order one):
// remembered once, never a status change. Returns false for an id that is already there.
export const noteProviderEvent = async (
    id: Types.ObjectId | string,
    eventId: string,
    session?: ClientSession,
): Promise<boolean> => {
    const result = await PaymentModel.updateOne(
        { _id: id, providerEventIds: { $ne: eventId } },
        { $push: { providerEventIds: { $each: [eventId], $slice: -MAX_PROVIDER_EVENT_IDS } } },
        { session, timestamps: false },
    );
    return result.modifiedCount === 1;
};

export const setBookingRef = async (
    id: Types.ObjectId | string,
    bookingRef: string,
    session: ClientSession,
): Promise<boolean> => {
    const result = await PaymentModel.updateOne(
        { _id: id, status: { $ne: 'processing' }, bookingRef: { $exists: false } },
        { $set: { bookingRef } },
        { session },
    );
    return result.modifiedCount === 1;
};
