import { Types } from 'mongoose';
import { logger } from '../../../core/logger.js';
import {
    ConflictError,
    EmailNotSentError,
    NotFoundError,
    UnauthorizedError,
} from '../../../shared/errors/AppError.js';
import { sendEmail, type SendResult } from '../../email/index.js';
import { usersService } from '../../users/service/index.js';
import { enquiriesRepository } from '../db/repository/index.js';
import { MAX_REPLIES, REPLY_CAP_REACHED, REPLY_IN_FLIGHT } from './constants.js';
import { buildReplyData } from './replyEmail.js';
import { withEvents, type EnquiryWithEvent } from './withEvents.js';

const readAgain = async (ref: string): Promise<EnquiryWithEvent> => {
    const enquiry = await enquiriesRepository.findByRef(ref);
    if (!enquiry) throw new NotFoundError('Enquiry not found.');
    const [joined] = await withEvents([enquiry]);
    return joined as EnquiryWithEvent;
};

// An e-mail step that throws must still end the entry, so a reply is never left `queued`.
const trySend = async (...args: Parameters<typeof sendEmail>): Promise<SendResult> => {
    try {
        return await sendEmail(...args);
    } catch {
        return { status: 'failed', reason: 'unavailable' };
    }
};

// An administrator's reply to an enquiry, sent to the e-mail saved on the enquiry (never to one
// from the request). Order: save the reply as `queued` (one conditional write), send the e-mail
// with no transaction open, then end the entry as `sent` (and the enquiry `replied`) or `failed`.
// `sent` means the SMTP server accepted the message. The key of a reply is (enquiry, admin,
// trimmed text): the same text in flight is 409, the same text already sent is answered again
// with 201 and no second e-mail, and the same text that failed is retried on its own entry.
// A failed send is 502 and the entry stays `failed` for a retry; nothing is sent automatically.
export const replyToEnquiry = async (
    ref: string,
    message: string,
    adminId: string,
    now: Date = new Date(),
): Promise<EnquiryWithEvent> => {
    const found = await enquiriesRepository.findByRef(ref);
    if (!found) throw new NotFoundError('Enquiry not found.');
    const [joined] = await withEvents([found]);
    const target = joined as EnquiryWithEvent;
    const { enquiry } = target;

    const admin = await usersService.findById(adminId);
    if (!admin) throw new UnauthorizedError();
    const buyer = await usersService.findById(String(enquiry.userId));
    const adminUserId = new Types.ObjectId(String(admin._id));

    const claim = await enquiriesRepository.claimReply({
        ref,
        adminUserId,
        by: usersService.fullName(admin),
        toEmail: enquiry.email,
        message,
        maxReplies: MAX_REPLIES,
    });

    if (claim === 'none') {
        const current = await readAgain(ref);
        const same = current.enquiry.replies.find(
            (r) => adminUserId.equals(r.adminUserId) && r.message === message,
        );
        if (same?.deliveryStatus === 'sent') return current; // the same reply again: no second e-mail
        if (same) throw new ConflictError(REPLY_IN_FLIGHT);
        throw new ConflictError(REPLY_CAP_REACHED);
    }

    const result = await trySend({
        template: 'enquiryReply',
        to: enquiry.email,
        data: buildReplyData(target, buyer?.firstName, message),
    });

    const sent = result.status === 'sent';
    const finished = await enquiriesRepository.finishReply({
        ref,
        adminUserId,
        message,
        outcome: sent ? 'sent' : 'failed',
        at: sent ? now : new Date(),
    });
    // No personal data in the log: the reference is the only identifier.
    if (!finished) logger.error('Reply entry was not queued when the send ended', { ref });

    if (!sent) throw new EmailNotSentError();
    return readAgain(ref);
};
