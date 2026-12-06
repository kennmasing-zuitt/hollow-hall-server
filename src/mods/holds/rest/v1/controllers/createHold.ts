import type { Request, Response } from 'express';
import { currentUser } from '../../../../../core/auth/identity.js';
import { NotFoundError } from '../../../../../shared/errors/AppError.js';
import { holdsService } from '../../../service/index.js';
import { toHoldResponse } from '../dto/hold.dto.js';
import { CreateHoldInput, idempotencyKeyOf, parseHoldBody } from '../dto/holdInput.dto.js';

const isEventId = (value: string): boolean => /^[0-9a-fA-F]{24}$/.test(value);

// 201 { hold }. A repeated Idempotency-Key from the same user is 200 with the same hold.
export const createHold = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    const body = parseHoldBody(CreateHoldInput, req.body);
    const key = idempotencyKeyOf(req);
    // A bad id cannot name an event: 404, like the event page
    if (!isEventId(body.eventId)) throw new NotFoundError('Event not found.');
    const now = new Date();
    const { hold, event, created } = await holdsService.createHold(user.id, body, key, now);
    res.status(created ? 201 : 200).json({ hold: toHoldResponse(hold, event, now) });
};
