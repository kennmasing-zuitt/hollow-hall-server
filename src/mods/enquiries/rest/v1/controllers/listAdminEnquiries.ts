import type { Request, Response } from 'express';
import { enquiriesService } from '../../../service/index.js';
import type { AdminEnquiriesQueryInput } from '../dto/adminListQuery.dto.js';
import { toAdminEnquiry } from '../dto/enquiry.dto.js';

export const listAdminEnquiries = async (req: Request, res: Response): Promise<void> => {
    const query = req.validatedQuery as AdminEnquiriesQueryInput;
    const { items, page, pageSize, total, totalPages, counts } =
        await enquiriesService.listAdminEnquiries(query);
    res.json({ items: items.map(toAdminEnquiry), page, pageSize, total, totalPages, counts });
};
