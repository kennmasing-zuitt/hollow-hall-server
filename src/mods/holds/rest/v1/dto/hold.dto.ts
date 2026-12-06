import { centavosToPesos } from '../../../../../shared/money.js';
import type { HoldRecord, HoldStatus } from '../../../db/hold.types.js';

// The public hold, in the shape of the client mock's `present()` (src/mocks/holds.js): pesos not
// centavos, no owner, and `expired` once the deadline has passed even when the expiry timer has
// not run yet. TODO(EBS-61): the route adds the live event to `event` (acts, doorsAt, tiers) and
// `tierId`/`tier`: the hold stores no tier type.
export interface HoldView {
    id: string;
    eventId: string;
    status: HoldStatus;
    expiresAt: Date;
    holdMinutes: number;
    event: { id: string; title: string; startsAt: Date; venue: string };
    purchaser: { name: string; email: string; mobile?: string };
    items: { tierId: string; name: string; qty: number; unitPrice: number; inclusions: string[] }[];
    qty: number;
    total: number;
    lines: { label: string; amount: number }[];
    currency: string;
    createdAt: Date;
    serverNow: string;
}

// An active hold reads as expired once `expiresAt` has passed. A paid hold never does.
export const holdStatusAt = (
    hold: Pick<HoldRecord, 'status' | 'expiresAt'>,
    now: Date,
): HoldStatus =>
    hold.status === 'active' && now.getTime() >= hold.expiresAt.getTime() ? 'expired' : hold.status;

export function toHoldView(hold: HoldRecord, now: Date = new Date()): HoldView {
    const items = hold.items.map((line) => ({
        tierId: line.tierId,
        name: line.name,
        qty: line.qty,
        unitPrice: centavosToPesos(line.unitPriceCentavos),
        inclusions: [...line.inclusions],
    }));
    return {
        id: String(hold._id),
        eventId: String(hold.eventId),
        status: holdStatusAt(hold, now),
        expiresAt: hold.expiresAt,
        holdMinutes: hold.holdMinutes,
        event: {
            id: String(hold.event.id),
            title: hold.event.title,
            startsAt: hold.event.startsAt,
            venue: hold.event.venue,
        },
        purchaser: {
            name: hold.purchaser.name,
            email: hold.purchaser.email,
            ...(hold.purchaser.mobile ? { mobile: hold.purchaser.mobile } : {}),
        },
        items,
        qty: hold.qty,
        total: centavosToPesos(hold.totalCentavos),
        lines: [
            // Worked out in centavos, so no float sum shows up as 0.30000000000000004
            ...hold.items.map((line) => ({
                label: `${line.qty} × ${line.name}`,
                amount: centavosToPesos(line.qty * line.unitPriceCentavos),
            })),
            { label: 'Delivery · e-ticket', amount: 0 },
        ],
        currency: hold.currency,
        createdAt: hold.createdAt,
        serverNow: now.toISOString(),
    };
}
