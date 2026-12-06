import type { Request, Response } from 'express';
import { NotFoundError } from '../../../../../../shared/errors/AppError.js';
import { eventsService } from '../../../../service/index.js';
import { toAdminEvent } from '../../dto/admin/adminEvent.dto.js';
import { parseEventId } from '../../dto/eventId.dto.js';

export const getAdminEvent = async (req: Request, res: Response): Promise<void> => {
    const id = parseEventId(req.params.id);
    if (!id) throw new NotFoundError('Event not found.');
    const event = await eventsService.admin.getAdminEvent(id);
    res.json({ event: toAdminEvent(event, new Date()) });
};
