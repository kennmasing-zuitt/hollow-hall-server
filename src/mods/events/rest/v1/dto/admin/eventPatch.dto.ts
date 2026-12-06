import { z } from 'zod';
import { MAX_TIERS, VISIBILITIES } from '../../../../db/event.model.js';
import type { EventPatchData as ServicePatch } from '../../../../service/admin/input.types.js';
import { instant, TierInput } from './tierInput.dto.js';

const TOO_LONG = (max: number): string => `Use ${max} characters or fewer.`;
const text = (max: number) => z.string().trim().max(max, TOO_LONG(max));
const shortList = (items: number, length: number) =>
    z.array(text(length), 'Use a list.').max(items, `Use ${items} items or fewer.`);

// "now" (or empty) = go live at once, an ISO instant = scheduled. Stored as no date / a date.
const GoLive = z
    .union([z.literal('now'), instant])
    .transform((value) => (value === 'now' ? null : value));

// What PATCH /admin/events/:id reads. Every field is optional: only the fields sent change.
// `status`, `sold`, `remaining`, `bookingCount` and other computed values are not here, so they
// are dropped. The flat venue fields of the client (`venue`, `venueName`, `venueAddress`,
// `venueDetail`, `city`) become the one embedded `venue` object.
export const EventPatch = z
    .object({
        title: text(120).optional(),
        headliner: text(80).optional(),
        presentedBy: text(120).optional(),
        description: text(200).optional(),
        acts: shortList(12, 60).optional(),
        startsAt: instant.optional(),
        gatesAt: instant.optional(),
        doorsLabel: text(40).optional(),
        organiser: text(120).optional(),
        organiserName: text(80).optional(),
        // The fixed list is the model's rule (an unchanged older value is not refused); "" clears it
        category: text(60).optional(),
        admission: text(120).optional(),
        visibility: z.enum(VISIBILITIES, 'Choose public or unlisted.').optional(),
        pick: z.boolean('Pick must be true or false.').optional(),
        tagline: text(120).optional(),
        ageLimit: text(40).optional(),
        weather: text(120).optional(),
        goodToKnow: z
            .object({
                idRequired: z.boolean().optional(),
                filmed: z.boolean().optional(),
                parking: z.boolean().optional(),
                pwd: z.boolean().optional(),
            })
            .optional(),
        lineup: z
            .object({ headliner: text(80).optional(), members: shortList(12, 60).optional() })
            .optional(),
        guestsNote: text(120).optional(),
        faq: z
            .array(
                z.object({
                    q: text(200).min(1, 'Enter the question.'),
                    a: text(600).min(1, 'Enter the answer.'),
                }),
            )
            .max(10, 'Use 10 or fewer.')
            .optional(),
        photoId: text(80).optional(),
        photoCredit: text(120).optional(),
        vipHeadline: text(200).optional(),
        vipNotIncluded: shortList(12, 120).optional(),
        goLive: GoLive.optional(),
        salesStartAt: instant.optional(),
        // Flat venue fields (the client's names)
        venue: text(120).optional(),
        venueName: text(120).optional(),
        venueAddress: text(200).optional(),
        venueDetail: text(200).optional(),
        city: text(60).optional(),
        tiers: z.array(TierInput).max(MAX_TIERS, `Use ${MAX_TIERS} tiers or fewer.`).optional(),
    })
    .transform(({ venue, venueName, venueAddress, venueDetail, city, ...rest }) => {
        const embedded = {
            ...(venue === undefined ? {} : { label: venue }),
            ...(venueName === undefined ? {} : { name: venueName }),
            ...(venueAddress === undefined ? {} : { address: venueAddress }),
            ...(venueDetail === undefined ? {} : { detail: venueDetail }),
            ...(city === undefined ? {} : { city }),
        };
        return { ...rest, ...(Object.keys(embedded).length > 0 ? { venue: embedded } : {}) };
    });

// Compile-time check: what this DTO produces is what the service accepts
export type EventPatchData = z.infer<typeof EventPatch>;
const _acceptedByService = (patch: EventPatchData): ServicePatch => patch;
void _acceptedByService;
