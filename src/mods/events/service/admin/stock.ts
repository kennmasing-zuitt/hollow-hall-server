import { ConflictError, ValidationError } from '../../../../shared/errors/AppError.js';
import type { TierRecord } from '../../db/event.types.js';

export interface TierStock {
    quantity: number | null;
    remaining: number | null;
}

// Stock after an admin edits a tier's quantity. `remaining` is quantity - sold - active holds,
// so `quantity - remaining` is what is already committed (sold plus held). The new quantity may
// not go below what was sold (422) or below what is committed (409: tickets are held for
// buyers). `remaining` moves by the same amount as the quantity, never by a value from the
// client.
export function restock(
    stored: Pick<TierRecord, 'quantity' | 'remaining' | 'sold'> | undefined,
    quantity: number | null,
    path: string,
): TierStock {
    const sold = stored?.sold ?? 0;
    const oldQuantity = stored?.quantity ?? 0;
    const oldRemaining = stored?.remaining ?? 0;
    const committed = oldQuantity - oldRemaining;

    if (quantity === null) {
        // An enquiry tier has no stock
        if (committed > 0 || sold > 0) {
            throw new ConflictError(
                'A tier with tickets sold or held cannot become an enquiry tier.',
            );
        }
        return { quantity: null, remaining: null };
    }
    if (quantity < sold) {
        throw new ValidationError({ [path]: 'Quantity cannot be below the tickets sold.' });
    }
    if (quantity < committed) {
        throw new ConflictError('Tickets are held for this tier; try a higher quantity.');
    }
    return { quantity, remaining: oldRemaining + (quantity - oldQuantity) };
}

// Tickets held for buyers right now (not sold, not available)
export const heldCount = (tier: Pick<TierRecord, 'quantity' | 'remaining' | 'sold'>): number =>
    Math.max(0, (tier.quantity ?? 0) - (tier.remaining ?? 0) - (tier.sold ?? 0));
