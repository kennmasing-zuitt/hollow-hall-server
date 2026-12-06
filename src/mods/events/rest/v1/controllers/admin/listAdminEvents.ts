import type { Request, Response } from 'express';
import { eventsService } from '../../../../service/index.js';
import { toAdminEvent } from '../../dto/admin/adminEvent.dto.js';
import type { AdminListQueryInput } from '../../dto/admin/adminListQuery.dto.js';

export const listAdminEvents = async (req: Request, res: Response): Promise<void> => {
    const now = new Date();
    const query = req.validatedQuery as AdminListQueryInput;
    const { items, counts, page, pageSize, total, totalPages } =
        await eventsService.admin.listAdminEvents(query, now);
    res.json({
        items: items.map((event) => toAdminEvent(event, now)),
        page,
        pageSize,
        total,
        totalPages,
        counts,
    });
};
