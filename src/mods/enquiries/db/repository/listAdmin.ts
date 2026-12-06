import type { ClientSession } from 'mongoose';
import { EnquiryModel } from '../enquiry.model.js';
import type { EnquiryRecord, EnquiryStatus } from '../enquiry.types.js';

export interface ListAdminFilter {
    status?: EnquiryStatus;
    page: number;
    pageSize: number;
}

// One page, newest first. The reference breaks a tie, so the order never jumps between requests.
// The filter is built here from a checked status: nothing from the client reaches MongoDB as is.
export const listAdmin = async (
    { status, page, pageSize }: ListAdminFilter,
    session?: ClientSession,
): Promise<{ items: EnquiryRecord[]; total: number }> => {
    const filter = status ? { status } : {};
    const [items, total] = await Promise.all([
        EnquiryModel.find(filter)
            .sort({ createdAt: -1, ref: -1 })
            .skip((page - 1) * pageSize)
            .limit(pageSize)
            .session(session ?? null)
            .lean<EnquiryRecord[]>(),
        EnquiryModel.countDocuments(filter).session(session ?? null),
    ]);
    return { items, total };
};
