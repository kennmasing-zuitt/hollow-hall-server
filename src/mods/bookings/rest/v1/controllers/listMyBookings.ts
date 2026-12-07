import type { Request, Response } from 'express';
import { currentUser } from '../../../../../core/auth/identity.js';
import { bookingsService } from '../../../service/index.js';
import { toBookingListItem } from '../dto/booking.dto.js';
import type { BookingsQueryInput } from '../dto/bookingsQuery.dto.js';

// The signed-in user's confirmed and cancelled bookings. A row never has the QR code.
export const listMyBookings = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    const query = req.validatedQuery as BookingsQueryInput;
    const now = new Date();
    const { items, page, pageSize, total, totalPages } = await bookingsService.listMine(
        user.id,
        query,
    );
    const deadlines = await bookingsService.cancelDeadlines(items);
    res.json({
        bookings: items.map((booking) => toBookingListItem(booking, now, deadlines(booking))),
        page,
        pageSize,
        total,
        totalPages,
    });
};
