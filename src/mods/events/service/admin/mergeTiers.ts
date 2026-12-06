import { randomBytes } from 'node:crypto';
import { ConflictError, ValidationError } from '../../../../shared/errors/AppError.js';
import type { TierRecord } from '../../db/event.types.js';
import type { TierInputData } from './input.types.js';
import { heldCount, restock } from './stock.js';

const newTierId = (): string => `t_${randomBytes(4).toString('hex')}`;

// Fields where null or "" means "clear it"; the rest keep null (an enquiry tier's price).
const CLEARABLE = [
    'salesStartAt',
    'salesEndAt',
    'description',
    'ageRule',
    'releaseLabel',
    'entryNote',
    'maxParty',
    'boxes',
    'photoId',
] as const;

// The tier list after an edit. The server owns `sold`, `booked`, `remaining` and `sortOrder`;
// a stored tier keeps everything the editor did not send (waitlist, boxes, maxParty, sales
// window); ids never change; a tier with no id is new. Removing a tier that has sold or held
// tickets is refused.
export function mergeTiers(stored: TierRecord[], input: TierInputData[]): TierRecord[] {
    const ids = input.map((tier) => tier.id ?? newTierId());
    const seen = new Set<string>();
    ids.forEach((id, index) => {
        if (seen.has(id)) {
            throw new ValidationError({ [`tiers.${index}.id`]: 'Tier ids must be unique.' });
        }
        seen.add(id);
    });

    for (const tier of stored) {
        if (seen.has(tier.id)) continue;
        if ((tier.sold ?? 0) > 0 || (tier.booked ?? 0) > 0) {
            throw new ConflictError('A tier with tickets sold cannot be removed.');
        }
        if (heldCount(tier) > 0) {
            throw new ConflictError('A tier with tickets held cannot be removed.');
        }
    }

    const byId = new Map(stored.map((tier) => [tier.id, tier]));
    return input.map((tier, index) => {
        const id = ids[index] as string;
        const before = byId.get(id);
        const next: Record<string, unknown> = { ...before };
        for (const [key, value] of Object.entries(tier)) {
            if (value === undefined || key === 'id') continue;
            if (
                (CLEARABLE as readonly string[]).includes(key) &&
                (value === null || value === '')
            ) {
                delete next[key];
            } else {
                next[key] = value;
            }
        }
        const enquiry = tier.type === 'enquire';
        const stock = restock(
            before,
            enquiry ? null : (tier.quantity ?? before?.quantity ?? null),
            `tiers.${index}.quantity`,
        );
        return {
            ...next,
            id,
            priceCentavos: enquiry ? null : (next.priceCentavos ?? null),
            ...stock,
            sold: before?.sold ?? 0,
            sortOrder: index + 1,
        } as TierRecord;
    });
}
