import type { Request, Response } from 'express';
import { currentUser } from '../../../../../core/auth/identity.js';
import { NotFoundError } from '../../../../../shared/errors/AppError.js';
import { paymentsService } from '../../../service/index.js';
import { toPaymentView } from '../dto/payment.dto.js';
import { parseObjectId } from '../dto/paymentId.dto.js';

export const getPayment = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    const id = parseObjectId(req.params.id);
    if (!id) throw new NotFoundError('Payment not found.');
    res.json({ payment: toPaymentView(await paymentsService.getPayment(user.id, id)) });
};
