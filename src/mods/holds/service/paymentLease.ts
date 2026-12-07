import type { Session } from '../../../core/db/withTransaction.js';

// The payment lease (Kenneth, 3A): while a payment attempt is `processing`, the hold is not
// ended by the expiry timer or by DELETE, for at most LEASE_MS past `expiresAt`. After that the
// hold may end, and a provider success that still arrives is refunded, never booked (rule 4).
// The payments module owns the attempts; it registers this check when it loads, so holds never
// imports payments. With no check registered the lease is off: the hold ends on time.
export const LEASE_MS = 15 * 60_000;

export type PaymentLeaseCheck = (holdId: string, session: Session) => Promise<boolean>;

let check: PaymentLeaseCheck | null = null;

// Pass null to remove the check (tests)
export function setPaymentLeaseCheck(fn: PaymentLeaseCheck | null): void {
    check = fn;
}

// True when a payment attempt of this hold is `processing` and `now` is within the lease
export async function leaseHolds(
    hold: { _id: unknown; expiresAt: Date },
    session: Session,
    now: Date,
): Promise<boolean> {
    if (!check || now.getTime() >= hold.expiresAt.getTime() + LEASE_MS) return false;
    return check(String(hold._id), session);
}
