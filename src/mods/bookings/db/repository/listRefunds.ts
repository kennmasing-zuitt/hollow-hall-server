import { Types, type ClientSession, type QueryFilter } from 'mongoose';
import { BookingModel, REFUND_STATUSES } from '../booking.model.js';
import type { BookingRecord, RefundListRecord, RefundStatus } from '../booking.types.js';

export interface ListRefundsFilter {
    status?: RefundStatus;
    page: number;
    pageSize: number;
}

export interface RefundCounts {
    all: number;
    pending: number;
    refunded: number;
    failed: number;
}

const HAS_REFUND = { 'refund.status': { $in: [...REFUND_STATUSES] } };

// One page of the bookings that have a refund, newest refund first. The booking reference breaks a
// tie, so the order never jumps between requests. The filter is built here from a checked status:
// nothing from the client reaches MongoDB as it is. Only the fields a row needs are read.
export const listRefunds = async (
    { status, page, pageSize }: ListRefundsFilter,
    session?: ClientSession,
): Promise<{ items: RefundListRecord[]; total: number }> => {
    const filter = status ? { 'refund.status': status } : HAS_REFUND;
    const [items, total] = await Promise.all([
        BookingModel.find(filter)
            .select('ref name totalCentavos event.id event.title refund')
            .sort({ 'refund.updatedAt': -1, ref: -1 })
            .skip((page - 1) * pageSize)
            .limit(pageSize)
            .session(session ?? null)
            .lean<RefundListRecord[]>(),
        BookingModel.countDocuments(filter).session(session ?? null),
    ]);
    return { items, total };
};

// Every refund counted by status, whatever the page filter says
export const countRefunds = async (session?: ClientSession): Promise<RefundCounts> => {
    const rows = await BookingModel.aggregate<{ _id: RefundStatus; n: number }>([
        { $match: HAS_REFUND },
        { $group: { _id: '$refund.status', n: { $sum: 1 } } },
    ]).session(session ?? null);
    const counts: RefundCounts = { all: 0, pending: 0, refunded: 0, failed: 0 };
    for (const row of rows) {
        counts[row._id] = row.n;
        counts.all += row.n;
    }
    return counts;
};

// Where the timer's scan stopped: the last row's `refund.updatedAt` and `_id`
export interface RefundScanCursor {
    updatedAt: Date;
    id: string;
}

export interface PendingRefundRow {
    ref: string;
    refund: RefundListRecord['refund'];
    cursor: RefundScanCursor;
}

// One page of the refunds still `pending` that nobody touched since `before`, oldest first, in the
// fixed order (refund.updatedAt, _id). `after` is the cursor of the last row of the page before, so
// a caller can walk ALL of them: a refund that stays `pending` after a step keeps its updatedAt and
// must not hide the newer ones behind it. Cursor values come from an earlier page, never the client.
// (Index `refund.status_1_refund.updatedAt_-1` finds the rows; the `_id` tie-break is sorted in
// memory over the pending set, which is small.)
export const findPendingRefunds = async (
    before: Date,
    limit: number,
    after?: RefundScanCursor,
    session?: ClientSession,
): Promise<PendingRefundRow[]> => {
    const filter: QueryFilter<BookingRecord> = after
        ? {
              'refund.status': 'pending',
              $or: [
                  { 'refund.updatedAt': { $gt: after.updatedAt, $lt: before } },
                  {
                      'refund.updatedAt': after.updatedAt,
                      _id: { $gt: new Types.ObjectId(after.id) },
                  },
              ],
          }
        : { 'refund.status': 'pending', 'refund.updatedAt': { $lt: before } };
    const rows = await BookingModel.find(filter)
        .select('ref refund')
        .sort({ 'refund.updatedAt': 1, _id: 1 })
        .limit(limit)
        .session(session ?? null)
        .lean<{ _id: Types.ObjectId; ref: string; refund: RefundListRecord['refund'] }[]>();
    return rows.map((row) => ({
        ref: row.ref,
        refund: row.refund,
        cursor: { updatedAt: row.refund.updatedAt, id: String(row._id) },
    }));
};
