import { withTransaction } from '../../../core/db/withTransaction.js';
import { UnauthorizedError } from '../../../shared/errors/AppError.js';
import { eventsService } from '../../events/service/index.js';
import { usersService } from '../../users/service/index.js';
import type { HoldRecord } from '../db/hold.types.js';
import { holdsRepository } from '../db/repository/index.js';
import { TicketsUnavailableError } from './errors.js';
import { cappedExpiry, holdCapFor } from './holdCap.js';
import { withLiveEvent, type HoldResult } from './holdResult.js';
import { normalizeLines, type LineInput } from './normalizeLines.js';
import { priceLines } from './priceLines.js';

const MINUTE_MS = 60_000;
const MONGO_DUPLICATE_KEY = 11000;

export interface CreateHoldInput {
    eventId: string;
    lines: LineInput[];
}

// `created` is false when the same user's Idempotency-Key found the hold made before: no second
// reservation was made.
export interface CreatedHold extends HoldResult {
    created: boolean;
}

const isDuplicateKey = (err: unknown): boolean =>
    (err as { code?: unknown } | null)?.code === MONGO_DUPLICATE_KEY;

// Holds the tickets for a signed-in user: reads the event, prices the lines from it, takes the
// stock with one conditional write and inserts the hold, all in one transaction. Any failure
// aborts the transaction, so tickets taken for a hold that was not saved come back at once.
// The deadline is now + the longest hold time of the chosen tiers, cut at the earliest sales close
// of those tiers (or the event start where a tier has none): see holdCap (EBS-105).
export async function createHold(
    userId: string,
    input: CreateHoldInput,
    idempotencyKey: string | undefined,
    now: Date = new Date(),
): Promise<CreatedHold> {
    const run = (): Promise<{ hold: HoldRecord; created: boolean }> =>
        withTransaction(async (session) => {
            if (idempotencyKey) {
                const existing = await holdsRepository.findOwnedByKey(
                    userId,
                    idempotencyKey,
                    session,
                );
                if (existing) return { hold: existing, created: false };
            }

            const event = await eventsService.getPublicEvent(input.eventId, session);
            const lines = normalizeLines(input.lines);
            const priced = priceLines(event, lines, new Map(), now);
            // A zero-length hold is never saved (tier availability already refuses these times)
            const cap = holdCapFor(
                event,
                lines.map((line) => line.tierId),
            );
            if (cap.getTime() <= now.getTime()) throw new TicketsUnavailableError();
            if (!(await eventsService.reserveStock(event._id, priced.take, session))) {
                throw new TicketsUnavailableError();
            }

            const user = await usersService.findById(userId, session);
            if (!user) throw new UnauthorizedError();
            const hold = await holdsRepository.insertHold(
                {
                    userId: user._id,
                    eventId: event._id,
                    expiresAt: cappedExpiry(
                        new Date(now.getTime() + priced.holdMinutes * MINUTE_MS),
                        cap,
                    ),
                    holdMinutes: priced.holdMinutes,
                    event: {
                        id: event._id,
                        title: event.title,
                        startsAt: event.startsAt,
                        venue: event.venue.label ?? '',
                    },
                    purchaser: {
                        name: usersService.fullName(user),
                        email: user.email,
                        ...(user.mobile ? { mobile: user.mobile } : {}),
                    },
                    items: priced.items,
                    qty: priced.qty,
                    totalCentavos: priced.totalCentavos,
                    currency: 'PHP',
                    ...(idempotencyKey ? { idempotencyKey } : {}),
                },
                session,
            );
            return { hold, created: true };
        });

    let made: Awaited<ReturnType<typeof run>>;
    try {
        made = await run();
    } catch (err) {
        // Two requests with the same key raced and the other one won: read its hold
        const existing =
            idempotencyKey && isDuplicateKey(err)
                ? await holdsRepository.findOwnedByKey(userId, idempotencyKey)
                : null;
        if (!existing) throw err;
        made = { hold: existing, created: false };
    }
    return { ...(await withLiveEvent(made.hold)), created: made.created };
}
