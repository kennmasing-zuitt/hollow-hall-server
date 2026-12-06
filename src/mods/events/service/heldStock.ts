import type { ClientSession } from 'mongoose';
import type { StockLine } from '../db/repository/index.js';
import { eventsRepository } from '../db/repository/index.js';

// Stock moves for holds (EBS-60). Both run in the caller's transaction and never open their
// own. A tier that is no longer on the event stops the whole transaction: stock is never
// half moved.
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
