import { centavosToPesos } from '../../../../../shared/money.js';
import { toPublicTier, type PublicTier } from '../../../../events/rest/v1/dto/publicEvent.dto.js';
import type { HoldEventView } from '../../../../events/service/index.js';
import type { HoldRecord, HoldStatus } from '../../../db/hold.types.js';

// The public hold, in the shape of the client mock's `present()` (src/mocks/holds.js): pesos not
// centavos, no owner and no idempotency key, and `expired` once the deadline has passed even
// when the expiry timer has not run yet. `toHoldResponse` adds the live event and the tier alias.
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

// The `hold` of a response: the view plus what the mock's `present()` adds: the live acts, doors
// time and tiers (with what is left now) inside `event`, and the first line as `tierId` / `tier`
// for the pages that read one tier. The tier type is the event's (the hold stores none); the
// inclusions are the hold's own, frozen when it was made.
export interface HoldResponse extends HoldView {
    event: HoldView['event'] & {
        acts: string[];
        doorsAt: string | null;
        tiers: PublicTier[];
    };
    tierId?: string;
    tier?: { id: string; name: string; type: 'ga' | 'vip'; vip: boolean; inclusions: string[] };
}

export function toHoldResponse(
    hold: HoldRecord,
    live: HoldEventView | null,
    now: Date = new Date(),
): HoldResponse {
    const view = toHoldView(hold, now);
    const first = view.items[0];
    const liveTier = live?.tiers.find((tier) => tier.id === first?.tierId);
    // An enquiry tier is shown as VIP (toPublicTier); a hold never has one
    const type = liveTier ? toPublicTier(liveTier).type : 'ga';
    return {
        ...view,
        event: {
            ...view.event,
            acts: live?.acts ?? [],
            doorsAt: live?.doorsAt?.toISOString() ?? null,
            tiers: [...(live?.tiers ?? [])]
                .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
                .map(toPublicTier),
        },
        ...(first
            ? {
                  tierId: first.tierId,
                  tier: {
                      id: first.tierId,
                      name: first.name,
                      type,
                      vip: type === 'vip',
                      inclusions: first.inclusions,
                  },
              }
            : {}),
    };
}
