import { NotFoundError } from '../../../shared/errors/AppError.js';
import { enquiriesRepository } from '../db/repository/index.js';
import { withEvents, type EnquiryWithEvent } from './withEvents.js';

// One enquiry by its HHE reference, for administrators.
export const getAdminEnquiry = async (ref: string): Promise<EnquiryWithEvent> => {
    const enquiry = await enquiriesRepository.findByRef(ref);
    if (!enquiry) throw new NotFoundError('Enquiry not found.');
    const [joined] = await withEvents([enquiry]);
    return joined as EnquiryWithEvent;
};
