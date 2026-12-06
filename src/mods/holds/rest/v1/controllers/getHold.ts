import type { Request, Response } from 'express';
import { currentUser } from '../../../../../core/auth/identity.js';
import { NotFoundError } from '../../../../../shared/errors/AppError.js';
import { holdsService } from '../../../service/index.js';
import { toHoldResponse } from '../dto/hold.dto.js';
import { parseHoldId } from '../dto/holdId.dto.js';

export const getHold = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    const id = parseHoldId(req.params.id);
    if (!id) throw new NotFoundError('Hold not found.');
    const now = new Date();
    const { hold, event } = await holdsService.getHold(user.id, id);
    res.json({ hold: toHoldResponse(hold, event, now) });
};
