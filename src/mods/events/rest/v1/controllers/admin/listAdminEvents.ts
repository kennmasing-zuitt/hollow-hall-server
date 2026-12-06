import type { Request, Response } from 'express';
import { eventsService } from '../../../../service/index.js';
import type { AdminListQueryInput } from '../../dto/admin/adminListQuery.dto.js';
import { toAdminEvents } from './adminEventViews.js';

export const listAdminEvents = async (req: Request, res: Response): Promise<void> => {
    const now = new Date();
    const query = req.validatedQuery as AdminListQueryInput;
    const { items, counts, page, pageSize, total, totalPages } =
        await eventsService.admin.listAdminEvents(query, now);
    res.json({
        items: await toAdminEvents(items, now),
        page,
        pageSize,
        total,
        totalPages,
        counts,
    });
};
