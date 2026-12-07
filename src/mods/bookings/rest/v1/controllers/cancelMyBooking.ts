import type { Request, Response } from 'express';
import { currentUser } from '../../../../../core/auth/identity.js';
import { NotFoundError } from '../../../../../shared/errors/AppError.js';
import { bookingsService } from '../../../service/index.js';
import { toBookingDetail } from '../dto/booking.dto.js';
import { parseBookingRef } from '../dto/bookingRef.dto.js';

// The owner cancels the whole booking. The body is never read: the amount comes from the payment and
// the tickets from the booking, so a request cannot choose either. The answer is the booking as it
// is at commit (refund `pending`, never "refunded").
export const cancelMyBooking = async (req: Request, res: Response): Promise<void> => {
    const user = currentUser(req);
    const ref = parseBookingRef(req.params.id);
    if (!ref) throw new NotFoundError('Booking not found.');
    const booking = await bookingsService.cancelMine(ref, user.id);
    const deadlines = await bookingsService.cancelDeadlines([booking]);
    res.set('Cache-Control', 'no-store');
    res.json({
        booking: toBookingDetail(booking, user.id, new Date(), deadlines(booking)),
    });
};
