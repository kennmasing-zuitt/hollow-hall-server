import type { ClientSession } from 'mongoose';
import { EnquiryModel } from '../enquiry.model.js';
import type { EnquiryRecord } from '../enquiry.types.js';

export type NewEnquiry = Pick<
    EnquiryRecord,
    | 'ref'
    | 'eventId'
    | 'tierId'
    | 'tierName'
    | 'userId'
    | 'name'
    | 'email'
    | 'mobile'
    | 'partySize'
    | 'occasion'
    | 'company'
    | 'notes'
    | 'newsOptIn'
>;

// A new enquiry is always `new` with no replies. The model checks every field before it writes.
export const insertEnquiry = async (
    fields: NewEnquiry,
    session: ClientSession,
): Promise<EnquiryRecord> => {
    const [doc] = await EnquiryModel.create([{ ...fields, status: 'new', replies: [] }], {
        session,
    });
    return (doc as NonNullable<typeof doc>).toObject() as unknown as EnquiryRecord;
};
