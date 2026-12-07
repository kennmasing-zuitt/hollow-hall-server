import { Types, type ClientSession } from 'mongoose';
import { BookingModel } from '../booking.model.js';

export interface EventRefundTotalsRow {
    eventId: string;
    // Bookings whose refund was started because the event was cancelled (the refund intent is
    // recorded; the provider has not necessarily confirmed it: decision 4A)
    startedCount: number;
    // Of those, the refunds that are still `pending` or `failed`
    openCount: number;
}

// The event-cancel refunds of some events, from the bookings (reason `event_cancelled`). One
// grouped read; an event with none has no row. Served by the `event.id` prefix of
// `event.id_1_status_1_createdAt_-1`.
export const eventRefundTotals = async (
    eventIds: readonly (Types.ObjectId | string)[],
    session?: ClientSession,
): Promise<EventRefundTotalsRow[]> => {
    if (eventIds.length === 0) return [];
    const ids = eventIds.map((id) => new Types.ObjectId(id));
    const rows = await BookingModel.aggregate<{
        _id: Types.ObjectId;
        startedCount: number;
        openCount: number;
    }>([
        { $match: { 'event.id': { $in: ids }, 'refund.reason': 'event_cancelled' } },
        {
            $group: {
                _id: '$event.id',
                startedCount: { $sum: 1 },
                openCount: {
                    $sum: { $cond: [{ $in: ['$refund.status', ['pending', 'failed']] }, 1, 0] },
                },
            },
        },
    ]).session(session ?? null);
    return rows.map((row) => ({
        eventId: String(row._id),
        startedCount: row.startedCount,
        openCount: row.openCount,
    }));
};
