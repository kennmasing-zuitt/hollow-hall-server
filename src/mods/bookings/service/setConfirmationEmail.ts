import type { Types } from 'mongoose';
import type { Session } from '../../../core/db/withTransaction.js';
import type { EmailStatus } from '../db/booking.types.js';
import { bookingsRepository } from '../db/repository/index.js';

// Records what happened to the confirmation e-mail after the booking was committed (EBS-63's
// trigger). `sent` only after the SMTP server accepted the message. Returns false when the
// e-mail was not in a status that may move to the new one.
export const setConfirmationEmail = (
    bookingId: Types.ObjectId | string,
    status: EmailStatus,
    session: Session,
    now: Date = new Date(),
): Promise<boolean> => bookingsRepository.setConfirmationEmail(bookingId, status, session, now);
