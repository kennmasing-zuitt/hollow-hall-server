import type { Types } from 'mongoose';
import { bookingsRepository } from '../db/repository/index.js';

export interface EventTotals {
    bookingCount: number;
    grossCentavos: number;
}

// What an event has really sold, from the confirmed bookings' frozen totals. A later price edit
// on the event never changes it. A cancelled booking is not counted (its tickets are back in
// stock). Keyed by event id; an event with no confirmed booking is missing from the map.
export async function eventTotals(
    eventIds: readonly (Types.ObjectId | string)[],
): Promise<Map<string, EventTotals>> {
    const rows = await bookingsRepository.eventTotals(eventIds);
    return new Map(
        rows.map(({ eventId, bookingCount, grossCentavos }) => [
            eventId,
            { bookingCount, grossCentavos },
        ]),
    );
}
