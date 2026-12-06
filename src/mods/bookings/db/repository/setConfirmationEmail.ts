import type { ClientSession, Types } from 'mongoose';
import { allowedFrom } from '../../../../shared/lifecycle/transitions.js';
import { BookingModel } from '../booking.model.js';
import type { EmailStatus } from '../booking.types.js';

// queued -> sent | failed (and failed -> queued for a retry), as a conditional write.
// `sentAt` is set only for `sent`, and `sent` means the SMTP server accepted the message.
// Returns false when the e-mail was not in a status that may move to `to`.
export const setConfirmationEmail = async (
    bookingId: Types.ObjectId | string,
    to: EmailStatus,
    session: ClientSession,
    now: Date = new Date(),
): Promise<boolean> => {
    const result = await BookingModel.updateOne(
        {
            _id: bookingId,
            'confirmationEmail.status': {
                $in: allowedFrom('confirmationEmail', to) as EmailStatus[],
            },
        },
        {
            $set: {
                'confirmationEmail.status': to,
                'confirmationEmail.sentAt': to === 'sent' ? now : null,
            },
        },
        { session },
    );
    return result.modifiedCount === 1;
};
