import { Types, type ClientSession } from 'mongoose';
import { BookingModel } from '../booking.model.js';

export interface EventTotalsRow {
    eventId: string;
    bookingCount: number;
    grossCentavos: number;
}

// Confirmed bookings and their frozen totals, per event (index event.id_1_status_1_createdAt_-1).
// One grouped read for a whole page of events; an event with no confirmed booking has no row.
export const eventTotals = async (
    eventIds: readonly (Types.ObjectId | string)[],
    session?: ClientSession,
): Promise<EventTotalsRow[]> => {
    if (eventIds.length === 0) return [];
    const ids = eventIds.map((id) => new Types.ObjectId(id));
    const rows = await BookingModel.aggregate<{
        _id: Types.ObjectId;
        bookingCount: number;
        grossCentavos: number;
    }>([
        { $match: { 'event.id': { $in: ids }, status: 'confirmed' } },
        {
            $group: {
                _id: '$event.id',
                bookingCount: { $sum: 1 },
                grossCentavos: { $sum: '$totalCentavos' },
            },
        },
    ]).session(session ?? null);
    return rows.map((row) => ({
        eventId: String(row._id),
        bookingCount: row.bookingCount,
        grossCentavos: row.grossCentavos,
    }));
};
