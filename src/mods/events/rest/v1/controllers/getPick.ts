import type { Request, Response } from 'express';
import { eventsService } from '../../../service/index.js';
import { toPublicEvent } from '../dto/publicEvent.dto.js';

export const getPick = async (_req: Request, res: Response): Promise<void> => {
    const now = new Date();
    const event = await eventsService.getPick(now);
    res.json({ event: event ? toPublicEvent(event, now) : null });
};
