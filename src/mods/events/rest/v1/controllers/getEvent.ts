import type { Request, Response } from 'express';
import { NotFoundError } from '../../../../../shared/errors/AppError.js';
import { eventsService } from '../../../service/index.js';
import { parseEventId } from '../dto/eventId.dto.js';
import { toPublicEvent } from '../dto/publicEvent.dto.js';

export const getEvent = async (req: Request, res: Response): Promise<void> => {
    const id = parseEventId(req.params.id);
    if (!id) throw new NotFoundError('Event not found.');
    const now = new Date();
    const event = await eventsService.getPublicEvent(id);
    res.json(toPublicEvent(event, now));
};
