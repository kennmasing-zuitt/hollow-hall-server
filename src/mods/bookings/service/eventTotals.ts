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

export interface EventRefundTotals {
    // Bookings whose refund was started because the event was cancelled (decision 4A: started,
    // not provider-confirmed)
    startedCount: number;
    // Of those, the refunds still `pending` or `failed`
    openCount: number;
}

// The event-cancel refunds of some events (EBS-67), keyed by event id; an event with none is
// missing from the map. The admin event view reads it for cancelled events only.
export async function eventRefundTotals(
    eventIds: readonly (Types.ObjectId | string)[],
): Promise<Map<string, EventRefundTotals>> {
    const rows = await bookingsRepository.eventRefundTotals(eventIds);
    return new Map(
        rows.map(({ eventId, startedCount, openCount }) => [eventId, { startedCount, openCount }]),
    );
}
