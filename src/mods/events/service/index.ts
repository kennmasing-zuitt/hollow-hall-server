import { adminEventsService } from './admin/index.js';
import { tierAvailability } from './availability.js';
import { bookingSnapshot } from './bookingSnapshot.js';
import { getCancelTimes } from './cancelTimes.js';
import { isCancelled, listCancelledEventIds } from './cancelledEvents.js';
import { getPick } from './getPick.js';
import { getPublicEvent } from './getPublicEvent.js';
import { commitStock, releaseSoldStock, reserveStock, returnStock } from './heldStock.js';
import { holdEvent } from './holdEvent.js';
import { listUpcoming } from './listUpcoming.js';
import { searchEvents } from './searchEvents.js';
import { eventSummaries } from './eventSummaries.js';

export const eventsService = {
    // The admin routes share this service with the public ones
    admin: adminEventsService,
    // For holds and bookings (EBS-60): called inside the caller's transaction
    bookingSnapshot,
    commitStock,
    // For the enquiry inbox (EBS-68): title, start and venue of events, any status
    eventSummaries,
    // For the buyer's cancel window (EBS-105): the live start and the last reschedule
    getCancelTimes,
    getPick,
    getPublicEvent,
    // For the hold view (EBS-61): the live acts, doors time and tiers
    holdEvent,
    // For the payments checks and the cancel sweeper (EBS-67)
    isCancelled,
    listCancelledEventIds,
    listUpcoming,
    // For the booking cancel (EBS-66): sold tickets go back to `remaining`, in the caller's transaction
    releaseSoldStock,
    reserveStock,
    returnStock,
    searchEvents,
    // For hold creation (EBS-61)
    tierAvailability,
};
export type { CancelTimes } from './cancelTimes.js';
export type { HoldEventView } from './holdEvent.js';
export { setEventTimesSavedHook } from './admin/eventSavedHook.js';
export type { EventTimesSavedHook } from './admin/eventSavedHook.js';
