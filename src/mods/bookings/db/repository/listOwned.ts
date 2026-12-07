import type { ClientSession, Types } from 'mongoose';
import { BookingModel } from '../booking.model.js';
import type { BookingRecord, BookingStatus } from '../booking.types.js';

export interface OwnedPage {
    skip: number;
    limit: number;
    statuses?: readonly BookingStatus[];
}

// A customer's own bookings, newest first (index userId_1_createdAt_-1). A page, never the
// whole list. No `qrSecret`.
export const listOwned = async (
    userId: Types.ObjectId | string,
    { skip, limit, statuses }: OwnedPage,
    session?: ClientSession,
): Promise<BookingRecord[]> => {
    return BookingModel.find({ userId, ...(statuses ? { status: { $in: statuses } } : {}) })
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .session(session ?? null)
        .lean<BookingRecord[]>();
};

// How many bookings the same filter matches (the total of the page)
export const countOwned = async (
    userId: Types.ObjectId | string,
    statuses?: readonly BookingStatus[],
    session?: ClientSession,
): Promise<number> => {
    return BookingModel.countDocuments({
        userId,
        ...(statuses ? { status: { $in: statuses } } : {}),
    }).session(session ?? null);
};
