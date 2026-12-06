import type { ClientSession, Types } from 'mongoose';
import { EnquiryModel } from '../enquiry.model.js';

export interface ReplyClaim {
    ref: string;
    adminUserId: Types.ObjectId;
    by: string;
    toEmail: string;
    // Already trimmed
    message: string;
    maxReplies: number;
}

// `retried`: a failed entry with the same admin and text went back to `queued`.
// `added`: a new `queued` entry was pushed. `none`: nothing matched (the caller reads again).
export type ClaimResult = 'retried' | 'added' | 'none';

// Takes the right to send one reply, with one conditional write per step and the matched count
// checked (never read-then-write). The entry is `queued` with no `sentAt` before any e-mail goes.
// Keyed by (enquiry, admin, text): that is the idempotency key, as the client sends no header.
export const claimReply = async (
    claim: ReplyClaim,
    session?: ClientSession,
): Promise<ClaimResult> => {
    const { ref, adminUserId, message } = claim;

    // a. A retry of a failed attempt reuses its entry: no second saved reply
    const retried = await EnquiryModel.updateOne(
        { ref, replies: { $elemMatch: { adminUserId, message, deliveryStatus: 'failed' } } },
        { $set: { 'replies.$[r].deliveryStatus': 'queued' } },
        {
            arrayFilters: [
                {
                    'r.adminUserId': adminUserId,
                    'r.message': message,
                    'r.deliveryStatus': 'failed',
                },
            ],
            session,
        },
    );
    if (retried.matchedCount === 1) return 'retried';

    // b. A new entry, unless the same reply is in flight or sent, or the enquiry is full
    const added = await EnquiryModel.updateOne(
        {
            ref,
            replies: {
                $not: {
                    $elemMatch: {
                        adminUserId,
                        message,
                        deliveryStatus: { $in: ['queued', 'sent'] },
                    },
                },
            },
            [`replies.${claim.maxReplies - 1}`]: { $exists: false },
        },
        {
            $push: {
                replies: {
                    message,
                    by: claim.by,
                    adminUserId,
                    toEmail: claim.toEmail,
                    sentAt: null,
                    deliveryStatus: 'queued',
                },
            },
        },
        { session },
    );
    return added.matchedCount === 1 ? 'added' : 'none';
};
