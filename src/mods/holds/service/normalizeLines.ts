import { MAX_ORDER_QTY, MIN_ORDER_QTY } from '../../../shared/orders.js';
import { HoldQuantityError } from './errors.js';

export interface LineInput {
    tierId: string;
    qty: number;
}

const MAX_LINES = 5;

// What the buyer asked for, as one line per tier: the same tier twice is added together and a
// line of 0 is dropped (as the client mock does). Then the order rule (AGENTS section 4): 1 to
// 6 tickets in total across all lines and 1 to 5 tiers. Anything else is 422, so an empty order
// and a seventh ticket both fail here, on create and on update.
export function normalizeLines(lines: readonly LineInput[]): LineInput[] {
    const merged = new Map<string, number>();
    for (const line of lines) merged.set(line.tierId, (merged.get(line.tierId) ?? 0) + line.qty);

    const kept = [...merged].filter(([, qty]) => qty > 0).map(([tierId, qty]) => ({ tierId, qty }));
    const total = kept.reduce((sum, line) => sum + line.qty, 0);
    if (total < MIN_ORDER_QTY || total > MAX_ORDER_QTY) {
        throw new HoldQuantityError(
            `Choose between ${MIN_ORDER_QTY} and ${MAX_ORDER_QTY} tickets.`,
        );
    }
    if (kept.length > MAX_LINES) {
        throw new HoldQuantityError(`Use 1 to ${MAX_LINES} ticket types.`, 'lines');
    }
    return kept;
}
