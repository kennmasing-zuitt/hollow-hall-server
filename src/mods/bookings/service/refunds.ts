import type { ClientSession } from 'mongoose';
import type { BookingRecord, RefundRecord, RefundStatus } from '../db/booking.types.js';
import { bookingsRepository } from '../db/repository/index.js';
import type { ListRefundsFilter, RefundClaim, RefundScanCursor } from '../db/repository/index.js';

// The refund half of the bookings service (EBS-65). The refunds module decides WHEN a refund moves;
// these are the only writes to `bookings.refund`, each a conditional write that reports whether it
// matched. None of them touches the booking's own status or `cancelledAt`.

export const findBooking = (ref: string, session?: ClientSession): Promise<BookingRecord | null> =>
    bookingsRepository.findByRef(ref, session);

export const setRefundIntent = (
    ref: string,
    refund: RefundRecord,
    session?: ClientSession,
): Promise<boolean> => bookingsRepository.setRefundIntent(ref, refund, session);

export const claimRefundAttempt = (
    ref: string,
    claim: RefundClaim,
    session?: ClientSession,
): Promise<boolean> => bookingsRepository.claimRefundAttempt(ref, claim, session);

export const settleRefund = (
    ref: string,
    idempotencyKey: string,
    to: Extract<RefundStatus, 'refunded' | 'failed'>,
    providerRefundId?: string,
    now?: Date,
): Promise<boolean> =>
    bookingsRepository.settleRefund(ref, idempotencyKey, to, providerRefundId, now);

export const setRefundProviderId = (
    ref: string,
    idempotencyKey: string,
    providerRefundId: string,
    now?: Date,
): Promise<boolean> =>
    bookingsRepository.setRefundProviderId(ref, idempotencyKey, providerRefundId, now);

export const listRefunds = (
    filter: ListRefundsFilter,
): ReturnType<typeof bookingsRepository.listRefunds> => bookingsRepository.listRefunds(filter);

export const countRefunds = (): ReturnType<typeof bookingsRepository.countRefunds> =>
    bookingsRepository.countRefunds();

export const findPendingRefunds = (
    before: Date,
    limit: number,
    after?: RefundScanCursor,
): ReturnType<typeof bookingsRepository.findPendingRefunds> =>
    bookingsRepository.findPendingRefunds(before, limit, after);
