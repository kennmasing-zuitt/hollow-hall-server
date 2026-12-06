import type { Request, Response } from 'express';
import { currentUser } from '../../../../../core/auth/identity.js';
import { NotFoundError } from '../../../../../shared/errors/AppError.js';
import { enquiriesService } from '../../../service/index.js';
import { toEnquiry } from '../dto/enquiry.dto.js';
import { isEventId, type EnquiryInputBody } from '../dto/enquiryInput.dto.js';

export const createEnquiry = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    const body = req.validatedData as EnquiryInputBody;
    // A bad id cannot name an event: 404, like the event page
    if (!isEventId(body.eventId)) throw new NotFoundError('Event not found.');
    const enquiry = await enquiriesService.createEnquiry(body, user.id);
    res.status(201).json({ enquiry: toEnquiry(enquiry) });
};
