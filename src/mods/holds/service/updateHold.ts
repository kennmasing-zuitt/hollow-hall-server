import { withTransaction } from '../../../core/db/withTransaction.js';
import { NotFoundError } from '../../../shared/errors/AppError.js';
import { eventsService } from '../../events/service/index.js';
import { holdsRepository } from '../db/repository/index.js';
import { assertCheckoutOpen } from './checkoutGuard.js';
import { cappedExpiry, holdCapFor } from './holdCap.js';
import { HoldEndedError, HoldPaymentInProgressError, TicketsUnavailableError } from './errors.js';
import { withLiveEvent, type HoldResult } from './holdResult.js';
import { leaseHolds } from './paymentLease.js';
import { normalizeLines, type LineInput } from './normalizeLines.js';
import { priceLines } from './priceLines.js';

// Changes the tickets of an active hold. The tiers are priced again from the event, the stock
// moves by the difference only (take more, give back less) and the hold is rewritten, all in one
// transaction. `holdMinutes` never changes and `expiresAt` never grows: it is cut at the live cap of the new
// tiers (holdCap, EBS-105), and a hold already past that cap is 410. A hold that is released, expired,
// overdue or paid is 410; one with a payment in progress is 409; an empty or too large order is 422 (the client calls DELETE to give
// everything back).
export async function updateHold(
    userId: string,
    holdId: string,
    lines: LineInput[],
    now: Date = new Date(),
): Promise<HoldResult> {
    const updated = await withTransaction(async (session) => {
        const hold = await holdsRepository.findOwnedById(holdId, userId, session);
        if (!hold) throw new NotFoundError('Hold not found.');
        assertCheckoutOpen(hold, now);
        // The amount of a payment in flight is fixed: the tickets cannot change under it
        if (await leaseHolds(hold, session, now)) throw new HoldPaymentInProgressError();

        const event = await eventsService.getPublicEvent(String(hold.eventId), session);
        const held = new Map<string, number>();
        for (const line of hold.items)
            held.set(line.tierId, (held.get(line.tierId) ?? 0) + line.qty);
        const wanted = normalizeLines(lines);
        // The hold is over once the live cap of its new tiers has passed (same answer as overdue)
        const cap = holdCapFor(
            event,
            wanted.map((line) => line.tierId),
        );
        if (cap.getTime() <= now.getTime()) throw new HoldEndedError();
        const priced = priceLines(event, wanted, held, now);

        if (!(await eventsService.reserveStock(event._id, priced.take, session))) {
            throw new TicketsUnavailableError();
        }
        await eventsService.returnStock(event._id, priced.giveBack, session);

        // The conditional write has the last word: a hold that ended meanwhile rolls it all back
        const changed = await holdsRepository.updateActiveItems(
            hold._id,
            userId,
            {
                items: priced.items,
                qty: priced.qty,
                totalCentavos: priced.totalCentavos,
                expiresAt: cappedExpiry(hold.expiresAt, cap),
            },
            session,
            now,
        );
        if (!changed) throw new HoldEndedError();
        return changed;
    });
    return withLiveEvent(updated);
}
