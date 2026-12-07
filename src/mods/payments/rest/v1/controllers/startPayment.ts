import type { Request, Response } from 'express';
import { currentUser } from '../../../../../core/auth/identity.js';
import { NotFoundError, ValidationError } from '../../../../../shared/errors/AppError.js';
import { paymentsService } from '../../../service/index.js';
import { parseStartPaymentBody } from '../dto/paymentInput.dto.js';
import { parseObjectId } from '../dto/paymentId.dto.js';
import { toPaymentView } from '../dto/payment.dto.js';

const MAX_KEY = 100;

// Optional header, as the hold route: a blank or longer-than-100 value is 422
function idempotencyKeyOf(req: Request): string | undefined {
    const raw = req.get('Idempotency-Key');
    if (raw === undefined) return undefined;
    const key = raw.trim();
    if (key.length < 1 || key.length > MAX_KEY) {
        throw new ValidationError({ 'Idempotency-Key': `Use 1 to ${MAX_KEY} characters.` });
    }
    return key;
}

// 201 { payment } (`processing`; `nextAction` only when the provider sends the buyer elsewhere to
// approve, for example an e-wallet). A repeated Idempotency-Key from the same user is 200 with the
// same payment.
export const startPayment = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    const holdId = parseObjectId(req.params.id);
    if (!holdId) throw new NotFoundError('Hold not found.');
    const input = parseStartPaymentBody(req.body);
    const { payment, created, redirectUrl } = await paymentsService.startPayment(
        user.id,
        holdId,
        input,
        idempotencyKeyOf(req),
    );
    res.status(created ? 201 : 200).json({
        payment: toPaymentView(payment),
        ...(redirectUrl ? { nextAction: { type: 'redirect', url: redirectUrl } } : {}),
    });
};
