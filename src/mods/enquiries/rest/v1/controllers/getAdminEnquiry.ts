import type { Request, Response } from 'express';
import { NotFoundError } from '../../../../../shared/errors/AppError.js';
import { enquiriesService } from '../../../service/index.js';
import { toAdminEnquiry } from '../dto/enquiry.dto.js';
import { parseEnquiryRef } from '../dto/enquiryRef.dto.js';

export const getAdminEnquiry = async (req: Request, res: Response): Promise<void> => {
    const ref = parseEnquiryRef(req.params.id);
    if (!ref) throw new NotFoundError('Enquiry not found.');
    const found = await enquiriesService.getAdminEnquiry(ref);
    res.json({ enquiry: toAdminEnquiry(found) });
};
