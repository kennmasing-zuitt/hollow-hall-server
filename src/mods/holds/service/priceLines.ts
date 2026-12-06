import { MAX_ORDER_QTY, sumCentavos, sumQty } from '../../../shared/orders.js';
import type { EventRecord } from '../../events/db/event.types.js';
import { eventsService } from '../../events/service/index.js';
import type { OrderLineRecord } from '../db/hold.types.js';
import { HoldQuantityError, TicketsUnavailableError } from './errors.js';
import { holdMinutesFor } from './holdMinutes.js';
import type { LineInput } from './normalizeLines.js';

export interface PricedOrder {
    items: OrderLineRecord[];
    qty: number;
    totalCentavos: number;
    holdMinutes: number;
    // Tickets to take from and give back to the tiers (never both for one tier)
    take: LineInput[];
    giveBack: LineInput[];
}

// Checks every wanted line against the event as it is now and prices it. Names, prices and
// inclusions come from the event, never from the request. `held` is what this hold already has
// per tier (empty on create): only tiers that need MORE tickets must be on sale with enough left,
// so a buyer can always keep or reduce what they hold. 409 for a tier that cannot be held,
// 422 (field `qty`) for more than what is left. The stock write is a separate conditional update
// (reserveStock), so a race lost after this check still ends in 409.
export function priceLines(
    event: EventRecord,
    lines: readonly LineInput[],
    held: ReadonlyMap<string, number>,
    now: Date,
): PricedOrder {
    const items: OrderLineRecord[] = [];
    const types: ('ga' | 'vip')[] = [];
    const take: LineInput[] = [];
    const giveBack: LineInput[] = [];

    for (const { tierId, qty } of lines) {
        const tier = event.tiers.find((t) => t.id === tierId);
        const price = tier?.priceCentavos;
        if (!tier || (tier.type !== 'ga' && tier.type !== 'vip') || price == null || price < 1) {
            throw new TicketsUnavailableError();
        }
        const already = held.get(tierId) ?? 0;
        if (qty > already) {
            if (eventsService.tierAvailability(tier, event, now) !== 'on_sale') {
                throw new TicketsUnavailableError();
            }
            const most = Math.min(MAX_ORDER_QTY, (tier.remaining ?? 0) + already);
            if (qty > most) throw new HoldQuantityError(`Choose between 1 and ${most} tickets.`);
            take.push({ tierId, qty: qty - already });
        } else if (qty < already) {
            giveBack.push({ tierId, qty: already - qty });
        }
        types.push(tier.type);
        items.push({
            tierId,
            name: tier.name,
            qty,
            unitPriceCentavos: price,
            inclusions: [...(tier.inclusions ?? [])],
        });
    }
    // A tier the hold had and the new order does not have goes back whole
    for (const [tierId, already] of held) {
        if (!lines.some((line) => line.tierId === tierId)) giveBack.push({ tierId, qty: already });
    }

    return {
        items,
        qty: sumQty(items),
        totalCentavos: sumCentavos(items),
        holdMinutes: holdMinutesFor(types),
        take,
        giveBack,
    };
}
