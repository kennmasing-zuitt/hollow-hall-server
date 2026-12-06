import type { ClientSession, Types } from 'mongoose';
import { BookingModel } from '../booking.model.js';
import type { BookingRecord, BookingWithSecret } from '../booking.types.js';

export const findByRef = async (
    ref: string,
    session?: ClientSession,
): Promise<BookingRecord | null> => {
    return BookingModel.findOne({ ref })
        .session(session ?? null)
        .lean<BookingRecord>();
};

// The only read that returns `qrSecret`, and only for the booking's owner: the owner is part of
// the query, so another user's booking looks like one that does not exist.
export const findOwnedByRefWithSecret = async (
    ref: string,
    userId: Types.ObjectId | string,
    session?: ClientSession,
): Promise<BookingWithSecret | null> => {
    return BookingModel.findOne({ ref, userId })
        .select('+qrSecret')
        .session(session ?? null)
        .lean<BookingWithSecret>();
};
