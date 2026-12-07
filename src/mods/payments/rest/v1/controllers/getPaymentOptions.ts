import type { Request, Response } from 'express';
import { currentUser } from '../../../../../core/auth/identity.js';
import { NotFoundError } from '../../../../../shared/errors/AppError.js';
import { paymentsService } from '../../../service/index.js';
import { parseObjectId } from '../dto/paymentId.dto.js';

export const getPaymentOptions = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    const holdId = parseObjectId(req.params.id);
    if (!holdId) throw new NotFoundError('Hold not found.');
    res.json(await paymentsService.getPaymentOptions(user.id, holdId));
};
