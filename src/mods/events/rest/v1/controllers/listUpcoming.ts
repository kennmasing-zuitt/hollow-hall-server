import type { Request, Response } from 'express';
import { eventsService } from '../../../service/index.js';
import { toPublicEvent } from '../dto/publicEvent.dto.js';

export const listUpcoming = async (_req: Request, res: Response): Promise<void> => {
    const now = new Date();
    const events = await eventsService.listUpcoming(now);
    res.json(events.map((event) => toPublicEvent(event, now)));
};
