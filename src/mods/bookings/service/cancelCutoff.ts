// A whole-booking cancel closes 24 hours before the event starts: the service refuses from then on
// and the booking view shows the same moment as `cancelUntil`.
export const CANCEL_CUTOFF_MS = 24 * 60 * 60 * 1000;

export interface CancelTimesInput {
    startsAt: Date;
    // When the admin last moved the start of an on-sale event
    rescheduledAt?: Date | null | undefined;
}

// The moment the buyer can cancel until (EBS-105, Kenneth 2026-12-07, decision 1C): the live start
// minus 24 hours. After a reschedule the buyer also gets 24 hours from the change, but never past
// the new start, so a start moved closer than 24 hours away is not a trap: the cutoff is the later
// of the two. It is never later than the start, so no cancel once the show has begun.
export function cancelUntil({ startsAt, rescheduledAt }: CancelTimesInput): Date {
    const base = startsAt.getTime() - CANCEL_CUTOFF_MS;
    if (!rescheduledAt) return new Date(base);
    const grace = Math.min(rescheduledAt.getTime() + CANCEL_CUTOFF_MS, startsAt.getTime());
    return new Date(Math.max(base, grace));
}
