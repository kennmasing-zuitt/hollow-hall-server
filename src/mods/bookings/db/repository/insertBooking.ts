import type { ClientSession } from 'mongoose';
import { BookingModel } from '../booking.model.js';
import type { BookingLineRecord, BookingRecord, BookingWithSecret } from '../booking.types.js';

export type NewBooking = Omit<
    BookingWithSecret,
    '_id' | 'createdAt' | 'updatedAt' | 'items' | 'qrSecret'
> & {
    items: BookingLineRecord[];
    // Made at confirmation only; a failed booking (late payment) has none
    qrSecret?: string;
};

// The model checks the order and the immutable fields. A second booking for the same hold,
// payment or reference is refused by the unique indexes (E11000).
export const insertBooking = async (
    fields: NewBooking,
    session: ClientSession,
): Promise<BookingRecord> => {
    const [doc] = await BookingModel.create([fields], { session });
    // The record leaves without the private code
    const { qrSecret: _qrSecret, ...record } = (doc as NonNullable<typeof doc>).toObject();
    return record as unknown as BookingRecord;
};
