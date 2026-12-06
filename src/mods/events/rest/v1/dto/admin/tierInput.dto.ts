import { z } from 'zod';
import { MAX_QUANTITY, TIER_TYPES } from '../../../../db/event.model.js';
import type { TierInputData as ServiceTierInput } from '../../../../service/admin/input.types.js';
import { Pesos } from './pesos.dto.js';

const TOO_LONG = (max: number): string => `Use ${max} characters or fewer.`;
const text = (max: number) => z.string().trim().max(max, TOO_LONG(max));
const list = (items: number, length: number) =>
    z.array(text(length), 'Use a list.').max(items, `Use ${items} items or fewer.`);

// An instant as ISO text with a zone, or null / "" to clear it.
export const instant = z
    .union([
        z.iso.datetime({ offset: true, message: 'Enter a valid date and time.' }),
        z.literal(''),
    ])
    .nullable()
    .transform((value) => (value ? new Date(value) : null));

// One tier as the editor sends it. `sold`, `booked`, `enquiries` and `remaining` are not read:
// the server owns them. A tier without `id` is new. Unknown keys are dropped.
export const TierInput = z
    .object({
        id: text(40).min(1, 'Tier id cannot be empty.').optional(),
        name: text(60).min(1, 'Enter a tier name.'),
        type: z.enum(TIER_TYPES, 'Choose a tier type.'),
        price: Pesos.nullable().optional(),
        quantity: z
            .number('Quantity must be a whole number.')
            .int('Quantity must be a whole number.')
            .min(1, 'Quantity must be at least 1.')
            .max(MAX_QUANTITY, `Quantity must be ${MAX_QUANTITY.toLocaleString('en-US')} or fewer.`)
            .nullable()
            .optional(),
        salesStartAt: instant.optional(),
        salesEndAt: instant.optional(),
        description: text(300).optional(),
        benefits: list(30, 120).optional(),
        inclusions: list(30, 120).optional(),
        summary: list(30, 120).optional(),
        includesAdmission: z.boolean().optional(),
        waitlist: z.boolean().optional(),
        ageRule: text(80).optional(),
        releaseLabel: text(40).optional(),
        entryNote: text(200).optional(),
        maxParty: z.number().int().min(1).max(6).nullable().optional(),
        boxes: z.number().int().min(0).nullable().optional(),
        photoId: text(80).optional(),
    })
    .superRefine((tier, ctx) => {
        if (tier.type === 'enquire') {
            if (tier.price != null) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['price'],
                    message: 'An enquiry tier has no price.',
                });
            }
            return;
        }
        if (tier.price == null) {
            ctx.addIssue({ code: 'custom', path: ['price'], message: 'Enter a price.' });
        }
        if (tier.quantity == null) {
            ctx.addIssue({ code: 'custom', path: ['quantity'], message: 'Enter a quantity.' });
        }
    })
    .transform(({ price, ...tier }) => ({
        ...tier,
        // undefined stays undefined (keep what is stored); null is an enquiry tier's price
        ...(price === undefined ? {} : { priceCentavos: price }),
    }));

// Compile-time check: what this DTO produces is what the service accepts
export type TierInputData = z.infer<typeof TierInput>;
const _acceptedByService = (tier: TierInputData): ServiceTierInput => tier;
void _acceptedByService;
