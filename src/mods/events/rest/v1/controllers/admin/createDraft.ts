import type { Request, Response } from 'express';
import { eventsService } from '../../../../service/index.js';
import { toAdminEvent } from '../../dto/admin/adminEvent.dto.js';

export const createDraft = async (_req: Request, res: Response): Promise<void> => {
    const event = await eventsService.admin.createDraft();
    res.status(201).json({ event: toAdminEvent(event, new Date()) });
};
