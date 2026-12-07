import type { Request, Response } from 'express';
import { bookingsService } from '../../../service/index.js';
import { toAdminBookingRow } from '../dto/adminBookingRow.dto.js';
import type { AdminBookingsQueryInput } from '../dto/adminBookingsQuery.dto.js';

export const listAdminBookings = async (req: Request, res: Response): Promise<void> => {
    const query = req.validatedQuery as AdminBookingsQueryInput;
    const { items, page, pageSize, total, totalPages, events, allTotal } =
        await bookingsService.listAdmin(query);
    res.json({
        items: items.map(toAdminBookingRow),
        page,
        pageSize,
        total,
        totalPages,
        events,
        allTotal,
    });
};
