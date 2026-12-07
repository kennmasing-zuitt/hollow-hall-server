import type { Request, Response } from 'express';
import { NotFoundError } from '../../../../../../shared/errors/AppError.js';
import { bookingsService } from '../../../../../bookings/service/index.js';
import { eventsService } from '../../../../service/index.js';
import { parseEventId } from '../../dto/eventId.dto.js';
import { toAdminEventView } from './adminEventViews.js';

// POST /admin/events/:id/cancel. The bookings service owns the work (event flip, holds, bookings,
// refunds); the answer is the event as it is after that and `refundedCount`: how many bookings
// had their refund STARTED (decision 4A), not how many the provider has confirmed.
export const cancelEvent = async (req: Request, res: Response): Promise<void> => {
    const id = parseEventId(req.params.id);
    if (!id) throw new NotFoundError('Event not found.');
    const { refundedCount } = await bookingsService.cancelEvent(id);
    const event = await eventsService.admin.getAdminEvent(id);
    res.json({ event: await toAdminEventView(event, new Date()), refundedCount });
};
