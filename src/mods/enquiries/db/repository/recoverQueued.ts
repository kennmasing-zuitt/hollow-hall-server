import type { ClientSession } from 'mongoose';
import { EnquiryModel } from '../enquiry.model.js';

// Turns every `queued` reply into `failed` (nothing is sent). Returns how many enquiries changed.
// Runs once at start-up: the API is one process, so a `queued` entry then is one whose send was
// cut off. The status of the enquiry and `sentAt` are not touched.
export const recoverQueued = async (session?: ClientSession): Promise<number> => {
    const result = await EnquiryModel.updateMany(
        { 'replies.deliveryStatus': 'queued' },
        { $set: { 'replies.$[r].deliveryStatus': 'failed' } },
        { arrayFilters: [{ 'r.deliveryStatus': 'queued' }], session },
    );
    return result.modifiedCount;
};
