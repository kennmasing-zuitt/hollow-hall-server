import type { ClientSession, Types } from 'mongoose';
import { EnquiryModel } from '../enquiry.model.js';

export interface ReplyFinish {
    ref: string;
    adminUserId: Types.ObjectId;
    message: string;
    outcome: 'sent' | 'failed';
    // Used for `sentAt` when the outcome is `sent`
    at: Date;
}

// Ends one `queued` entry with one conditional write. `sent` also moves the enquiry to `replied`
// in the same update: this is the only place that does. `failed` leaves `sentAt` empty and the
// status as it was. Returns false when no `queued` entry matched (nothing changed).
export const finishReply = async (
    finish: ReplyFinish,
    session?: ClientSession,
): Promise<boolean> => {
    const { ref, adminUserId, message } = finish;
    const set =
        finish.outcome === 'sent'
            ? {
                  'replies.$[r].deliveryStatus': 'sent',
                  'replies.$[r].sentAt': finish.at,
                  status: 'replied',
              }
            : { 'replies.$[r].deliveryStatus': 'failed' };
    const result = await EnquiryModel.updateOne(
        { ref, replies: { $elemMatch: { adminUserId, message, deliveryStatus: 'queued' } } },
        { $set: set },
        {
            arrayFilters: [
                {
                    'r.adminUserId': adminUserId,
                    'r.message': message,
                    'r.deliveryStatus': 'queued',
                },
            ],
            session,
        },
    );
    return result.matchedCount === 1;
};
