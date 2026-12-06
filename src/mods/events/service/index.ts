import { adminEventsService } from './admin/index.js';
import { tierAvailability } from './availability.js';
import { bookingSnapshot } from './bookingSnapshot.js';
import { getPick } from './getPick.js';
import { getPublicEvent } from './getPublicEvent.js';
import { commitStock, returnStock } from './heldStock.js';
import { listUpcoming } from './listUpcoming.js';
import { searchEvents } from './searchEvents.js';

export const eventsService = {
    // The admin routes share this service with the public ones
    admin: adminEventsService,
    // For holds and bookings (EBS-60): called inside the caller's transaction
    bookingSnapshot,
    commitStock,
    getPick,
    getPublicEvent,
    listUpcoming,
    returnStock,
    searchEvents,
    // For hold creation (EBS-61)
    tierAvailability,
};
