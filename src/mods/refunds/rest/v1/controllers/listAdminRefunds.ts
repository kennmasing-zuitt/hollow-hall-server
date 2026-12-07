import type { Request, Response } from 'express';
import { refundsService } from '../../../service/index.js';
import type { AdminRefundsQueryInput } from '../dto/adminRefundsQuery.dto.js';
import { toRefundRow } from '../dto/refundRow.dto.js';

export const listAdminRefunds = async (req: Request, res: Response): Promise<void> => {
    const query = req.validatedQuery as AdminRefundsQueryInput;
    const { items, page, pageSize, total, totalPages, counts } =
        await refundsService.listAdminRefunds(query);
    res.json({ items: items.map(toRefundRow), page, pageSize, total, totalPages, counts });
};
