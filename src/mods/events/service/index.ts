import { tierAvailability } from './availability.js';
import { getPick } from './getPick.js';
import { getPublicEvent } from './getPublicEvent.js';
import { listUpcoming } from './listUpcoming.js';
import { searchEvents } from './searchEvents.js';

export const eventsService = {
    getPick,
    getPublicEvent,
    listUpcoming,
    searchEvents,
    // For hold creation (EBS-61)
    tierAvailability,
};
