import { Types, type ClientSession, type QueryFilter } from 'mongoose';
import { BookingModel } from '../booking.model.js';
import type { BookingRecord, BookingStatus } from '../booking.types.js';

// The admin filters, already checked by the service. `from` is included and `to` is not (the
// booking's `createdAt`).
export interface AdminBookingFilter {
    eventId?: string;
    status?: BookingStatus;
    from?: Date;
    to?: Date;
}

// Built from checked values only: nothing from the client reaches MongoDB as it is.
function filterOf({ eventId, status, from, to }: AdminBookingFilter): QueryFilter<BookingRecord> {
    const filter: QueryFilter<BookingRecord> = {};
    if (eventId) filter['event.id'] = new Types.ObjectId(eventId);
    if (status) filter.status = status;
    if (from && to) filter.createdAt = { $gte: from, $lt: to };
    return filter;
}

// Newest first. The reference breaks a tie, so the order never jumps between requests. Never
// `qrSecret`: the schema does not select it.
const NEWEST_FIRST = { createdAt: -1, ref: -1 } as const;

export const listAdmin = async (
    filter: AdminBookingFilter,
    { skip, limit }: { skip: number; limit: number },
    session?: ClientSession,
): Promise<BookingRecord[]> => {
    return BookingModel.find(filterOf(filter))
        .sort(NEWEST_FIRST)
        .skip(skip)
        .limit(limit)
        .session(session ?? null)
        .lean<BookingRecord[]>();
};

export const countAdmin = async (
    filter: AdminBookingFilter,
    session?: ClientSession,
): Promise<number> => {
    return BookingModel.countDocuments(filterOf(filter)).session(session ?? null);
};

// Every booking ever made (the page's `allTotal`: a real count, whatever the filters say)
export const countAllBookings = async (session?: ClientSession): Promise<number> => {
    return BookingModel.countDocuments({}).session(session ?? null);
};

// The Event filter's choices: every event that has a booking, whatever the other filters say
export const distinctEvents = async (
    session?: ClientSession,
): Promise<{ id: string; title: string }[]> => {
    const rows = await BookingModel.aggregate<{ _id: Types.ObjectId; title: string }>([
        { $group: { _id: '$event.id', title: { $first: '$event.title' } } },
        { $sort: { title: 1, _id: 1 } },
    ]).session(session ?? null);
    return rows.map((row) => ({ id: String(row._id), title: row.title }));
};

// The whole matching set for the export, one document at a time (never a page, never all in memory)
export const cursorAdmin = (
    filter: AdminBookingFilter,
    session?: ClientSession,
): AsyncIterable<BookingRecord> & { close(): Promise<void> } => {
    return BookingModel.find(filterOf(filter))
        .sort(NEWEST_FIRST)
        .session(session ?? null)
        .lean<BookingRecord>()
        .cursor();
};
