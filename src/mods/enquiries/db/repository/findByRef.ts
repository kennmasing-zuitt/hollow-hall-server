import type { ClientSession } from 'mongoose';
import { EnquiryModel } from '../enquiry.model.js';
import type { EnquiryRecord } from '../enquiry.types.js';

export const findByRef = async (
    ref: string,
    session?: ClientSession,
): Promise<EnquiryRecord | null> => {
    return EnquiryModel.findOne({ ref })
        .session(session ?? null)
        .lean<EnquiryRecord>();
};
