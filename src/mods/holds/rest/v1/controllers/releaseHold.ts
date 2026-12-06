import type { Request, Response } from 'express';
import { currentUser } from '../../../../../core/auth/identity.js';
import { NotFoundError } from '../../../../../shared/errors/AppError.js';
import { holdsService } from '../../../service/index.js';
import { parseHoldId } from '../dto/holdId.dto.js';

export const releaseHold = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    const id = parseHoldId(req.params.id);
    if (!id) throw new NotFoundError('Hold not found.');
    await holdsService.releaseHold(user.id, id);
    res.status(204).end();
};
