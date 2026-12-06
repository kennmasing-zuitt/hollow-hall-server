import type { Request, Response } from 'express';
import { currentUser } from '../../../../../core/auth/identity.js';
import { NotFoundError } from '../../../../../shared/errors/AppError.js';
import { holdsService } from '../../../service/index.js';
import { toHoldResponse } from '../dto/hold.dto.js';
import { parseHoldId } from '../dto/holdId.dto.js';
import { UpdateHoldInput, parseHoldBody } from '../dto/holdInput.dto.js';

export const updateHold = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    const body = parseHoldBody(UpdateHoldInput, req.body);
    const id = parseHoldId(req.params.id);
    if (!id) throw new NotFoundError('Hold not found.');
    const now = new Date();
    const { hold, event } = await holdsService.updateHold(user.id, id, body.lines, now);
    res.json({ hold: toHoldResponse(hold, event, now) });
};
