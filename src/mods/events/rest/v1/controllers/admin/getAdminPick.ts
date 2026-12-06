import type { Request, Response } from 'express';
import { eventsService } from '../../../../service/index.js';

export const getAdminPick = async (_req: Request, res: Response): Promise<void> => {
    const event = await eventsService.admin.getAdminPick(new Date());
    res.json({ event: event ? { id: String(event._id), title: event.title } : null });
};
