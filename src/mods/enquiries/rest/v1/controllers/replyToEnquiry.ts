import type { Request, Response } from 'express';
import { currentUser } from '../../../../../core/auth/identity.js';
import { NotFoundError } from '../../../../../shared/errors/AppError.js';
import { enquiriesService } from '../../../service/index.js';
import { toAdminEnquiry } from '../dto/enquiry.dto.js';
import { parseEnquiryRef } from '../dto/enquiryRef.dto.js';
import { parseReplyInput } from '../dto/replyInput.dto.js';

export const replyToEnquiry = async (req: Request, res: Response): Promise<void> => {
    const admin = currentUser(req);
    // As the mock: an unknown reference is 404 before the text is judged
    const ref = parseEnquiryRef(req.params.id);
    if (!ref) throw new NotFoundError('Enquiry not found.');
    const { message } = parseReplyInput(req.body);
    const sent = await enquiriesService.replyToEnquiry(ref, message, admin.id);
    res.status(201).json({ enquiry: toAdminEnquiry(sent) });
};
