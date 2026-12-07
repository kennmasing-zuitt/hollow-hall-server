import type { ClientSession, Types } from 'mongoose';
import { BookingModel } from '../booking.model.js';

// The references of the confirmed bookings of one event, at most `limit` (index
// `event.id_1_status_1_createdAt_-1`), oldest first. Only references are read: the event cancel
// needs no buyer data. `exclude` keeps bookings that were already tried in this run out of the
// next page (one that failed stays confirmed and is tried again by a later run).
export const findConfirmedRefsByEvent = async (
    eventId: Types.ObjectId | string,
    limit: number,
    exclude: readonly string[] = [],
    session?: ClientSession,
): Promise<string[]> => {
    const rows = await BookingModel.find(
        {
            'event.id': eventId,
            status: 'confirmed' as const,
            ...(exclude.length ? { ref: { $nin: [...exclude] } } : {}),
        },
        { ref: 1 },
    )
        .sort({ createdAt: 1 })
        .limit(limit)
        .session(session ?? null)
        .lean<{ ref: string }[]>();
    return rows.map((row) => row.ref);
};
