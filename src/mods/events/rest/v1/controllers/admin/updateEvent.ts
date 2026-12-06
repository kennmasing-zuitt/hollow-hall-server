import type { Request, Response } from 'express';
import { NotFoundError } from '../../../../../../shared/errors/AppError.js';
import { eventsService } from '../../../../service/index.js';
import { toAdminEvent } from '../../dto/admin/adminEvent.dto.js';
import type { EventPatchData } from '../../dto/admin/eventPatch.dto.js';
import { parseEventId } from '../../dto/eventId.dto.js';

export const updateEvent = async (req: Request, res: Response): Promise<void> => {
    const id = parseEventId(req.params.id);
    if (!id) throw new NotFoundError('Event not found.');
    const now = new Date();
    const event = await eventsService.admin.updateEvent(
        id,
        req.validatedData as EventPatchData,
        now,
    );
    res.json({ event: toAdminEvent(event, now) });
};
