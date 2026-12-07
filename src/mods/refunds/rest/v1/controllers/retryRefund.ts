import type { Request, Response } from 'express';
import { RefundNotFoundError, refundsService } from '../../../service/index.js';
import { parseRefundRef } from '../dto/refundRef.dto.js';
import { toRefundRow } from '../dto/refundRow.dto.js';

// The body is never read: the amount is the one saved with the refund
export const retryRefund = async (req: Request, res: Response): Promise<void> => {
    const ref = parseRefundRef(req.params.id);
    if (!ref) throw new RefundNotFoundError();
    const row = await refundsService.retryRefund(ref);
    res.json({ refund: toRefundRow(row) });
};
