import type { Request, Response } from 'express';
import { NotFoundError } from '../../../../../shared/errors/AppError.js';
import { bookingsService } from '../../../service/index.js';
import { toAdminBookingDetail } from '../dto/booking.dto.js';
import { parseBookingRef } from '../dto/bookingRef.dto.js';

// Any customer's booking, without the QR code: the code is the owner's alone.
export const getAdminBooking = async (req: Request, res: Response): Promise<void> => {
    const ref = parseBookingRef(req.params.id);
    if (!ref) throw new NotFoundError('Booking not found.');
    const booking = await bookingsService.getAdmin(ref);
    const deadlines = await bookingsService.cancelDeadlines([booking]);
    res.json({ booking: toAdminBookingDetail(booking, new Date(), deadlines(booking)) });
};
