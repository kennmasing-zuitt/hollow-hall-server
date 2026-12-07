import type { ClientSession } from 'mongoose';
import type { StockLine } from '../db/repository/index.js';
import { eventsRepository } from '../db/repository/index.js';

// Stock moves for holds (EBS-60, EBS-61). Both run in the caller's transaction and never open their
// own. A tier that is no longer on the event stops the whole transaction: stock is never
// half moved.
// Takes tickets for a hold. `false` means a tier is short or gone and nothing changed: the caller
// answers 409 and aborts its transaction (statechart rule 2: never oversold).
export const reserveStock = (
    eventId: unknown,
    lines: StockLine[],
    session: ClientSession,
): Promise<boolean> => eventsRepository.reserveStock(eventId, lines, session);

export async function returnStock(
    eventId: unknown,
    lines: StockLine[],
    session: ClientSession,
): Promise<void> {
    if (!(await eventsRepository.returnStock(eventId, lines, session))) {
        throw new Error(`Stock for event ${String(eventId)} could not be returned`);
    }
}

export async function commitStock(
    eventId: unknown,
    lines: StockLine[],
    session: ClientSession,
): Promise<void> {
    if (!(await eventsRepository.commitStock(eventId, lines, session))) {
        throw new Error(`Stock for event ${String(eventId)} could not be marked sold`);
    }
}

// A confirmed booking was cancelled (EBS-66): its sold tickets go back to `remaining`. Fails the
// caller's transaction when a tier is gone or has fewer sold than the booking holds.
export async function releaseSoldStock(
    eventId: unknown,
    lines: StockLine[],
    session: ClientSession,
): Promise<void> {
    if (!(await eventsRepository.releaseSold(eventId, lines, session))) {
        throw new Error(`Sold stock for event ${String(eventId)} could not be released`);
    }
}
