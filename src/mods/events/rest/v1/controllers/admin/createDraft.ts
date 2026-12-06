import type { Request, Response } from 'express';
import { eventsService } from '../../../../service/index.js';
import { toAdminEventView } from './adminEventViews.js';

export const createDraft = async (_req: Request, res: Response): Promise<void> => {
    const event = await eventsService.admin.createDraft();
    res.status(201).json({ event: await toAdminEventView(event, new Date()) });
};
