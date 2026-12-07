import type { ClientSession } from 'mongoose';
import { eventsService } from '../../events/service/index.js';
import type { BookingRecord } from '../db/booking.types.js';
import { cancelUntil } from './cancelCutoff.js';

export type CancelDeadlines = (booking: Pick<BookingRecord, 'event'>) => Date;

// Reads the live start (and last reschedule) of the events of these bookings once, and returns the
// moment each booking can be cancelled until. The cancel and the booking views both use it, so
// `cancelUntil` shows what the cancel enforces (EBS-105). A booking whose event is gone falls back
// to its frozen start (the snapshot).
export async function cancelDeadlines(
    bookings: readonly Pick<BookingRecord, 'event'>[],
    session?: ClientSession,
): Promise<CancelDeadlines> {
    const ids = [...new Set(bookings.map((booking) => String(booking.event.id)))];
    const live = await eventsService.getCancelTimes(ids, session);
    return (booking) =>
        cancelUntil(live.get(String(booking.event.id)) ?? { startsAt: booking.event.startsAt });
}
