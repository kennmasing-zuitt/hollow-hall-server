import type { ClientSession } from 'mongoose';
import { EnquiryModel } from '../enquiry.model.js';

export interface EnquiryCounts {
    all: number;
    new: number;
    replied: number;
}

// All enquiries by status, in one aggregate. The admin filter does not change these numbers.
export const countByStatus = async (session?: ClientSession): Promise<EnquiryCounts> => {
    const groups = await EnquiryModel.aggregate<{ _id: string; count: number }>([
        { $group: { _id: '$status', count: { $sum: 1 } } },
    ]).session(session ?? null);
    const counts: EnquiryCounts = { all: 0, new: 0, replied: 0 };
    for (const { _id, count } of groups) {
        if (_id === 'new' || _id === 'replied') counts[_id] = count;
        counts.all += count;
    }
    return counts;
};
