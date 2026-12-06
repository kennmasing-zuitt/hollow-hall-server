import type { EventStatus, Visibility } from '../event.types.js';

// Public statuses: a draft is never public, a cancelled event stays visible with its status.
export const PUBLIC_STATUSES: EventStatus[] = ['on_sale', 'cancelled'];

// Listed means visibility public. Upcoming means it has not started.
export const listedUpcoming = (now: Date) => ({
    visibility: 'public' as Visibility,
    status: { $in: PUBLIC_STATUSES },
    startsAt: { $gte: now },
});
