import { Router } from 'express';
import { authenticate } from '../../../../core/middleware/authenticate.js';
import { createBookingLookupLimiter } from '../../../../core/middleware/rateLimit.js';
import { validate } from '../../../../core/middleware/validate.js';
import { bookingsController } from './controllers/index.js';
import { BookingsQuery } from './dto/bookingsQuery.dto.js';
import { BOOKINGS_PATHS } from './paths.js';

// A signed-in customer reads and cancels their own bookings (the cancel body is never read). The detail answers with the ticket QR text, so
// it has its own per-IP limit (the option is for tests; the app uses BOOKING_LOOKUP_RATE_LIMIT_MAX).
export function createBookingsRouter(options: { lookupLimit?: number } = {}): Router {
    const router = Router();
    router.use(authenticate);
    router.get(
        BOOKINGS_PATHS.list,
        validate(BookingsQuery, 'query'),
        bookingsController.listMyBookings,
    );
    router.get(
        BOOKINGS_PATHS.byId,
        createBookingLookupLimiter(options.lookupLimit),
        bookingsController.getMyBooking,
    );
    router.post(BOOKINGS_PATHS.cancel, bookingsController.cancelMyBooking);
    return router;
}

export const bookingsRouter = createBookingsRouter();
