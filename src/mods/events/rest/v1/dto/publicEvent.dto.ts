import type { EventRecord, TierRecord } from '../../../db/event.types.js';
import { isEventClosed, isTierSoldOut } from '../../../service/availability.js';

// The public shape the client mocks use (flat venue fields, pesos, `doorsAt`, computed status).
// Never sent: sold, quantity, booked, visibility, the draft / on_sale status, goLive, timestamps,
// goodToKnow (TODO(EBS-58): the ERD has no public copy policy for it yet).

const iso = (value: Date | null | undefined): string | undefined => value?.toISOString();

export interface PublicTier {
    id: string;
    name: string;
    type: 'ga' | 'vip';
    vip: boolean;
    onRequest: boolean;
    price: number | null;
    remaining: number | null;
    soldOut: boolean;
    salesStartAt?: string;
    salesEndAt?: string;
    sortOrder: number;
    description?: string;
    benefits: string[];
    inclusions: string[];
    summary: string[];
    includesAdmission: boolean;
    waitlist: boolean;
    ageRule?: string;
    releaseLabel?: string;
    entryNote?: string;
    maxParty?: number;
    boxesTotal?: number;
    boxesLeft?: number;
    photoId?: string;
}

// Stock shown to the buyer is never below 0 or above the quantity.
function publicRemaining(tier: TierRecord): number | null {
    if (tier.type === 'enquire' || tier.remaining == null) return null;
    const capped = Math.max(0, tier.remaining);
    return tier.quantity == null ? capped : Math.min(capped, tier.quantity);
}

export function toPublicTier(tier: TierRecord): PublicTier {
    const onRequest = tier.type === 'enquire';
    // An enquiry tier is a VIP tier the buyer asks about (no price, no stock)
    const type = tier.type === 'ga' ? 'ga' : 'vip';
    return {
        id: tier.id,
        name: tier.name,
        type,
        vip: type === 'vip',
        onRequest,
        price: onRequest || tier.priceCentavos == null ? null : tier.priceCentavos / 100,
        remaining: publicRemaining(tier),
        soldOut: isTierSoldOut(tier),
        salesStartAt: iso(tier.salesStartAt),
        salesEndAt: iso(tier.salesEndAt),
        sortOrder: tier.sortOrder ?? 0,
        description: tier.description ?? undefined,
        benefits: tier.benefits ?? [],
        inclusions: tier.inclusions ?? [],
        summary: tier.summary ?? [],
        includesAdmission: tier.includesAdmission ?? false,
        waitlist: tier.waitlist ?? false,
        ageRule: tier.ageRule ?? undefined,
        releaseLabel: tier.releaseLabel ?? undefined,
        entryNote: tier.entryNote ?? undefined,
        maxParty: tier.maxParty ?? undefined,
        boxesTotal: tier.boxes ?? undefined,
        boxesLeft: tier.boxes == null ? undefined : Math.max(0, tier.boxes - (tier.booked ?? 0)),
        photoId: tier.photoId ?? undefined,
    };
}

// scheduled (on sale, not started), past (started), cancelled
function publicStatus(event: EventRecord, now: Date): 'scheduled' | 'past' | 'cancelled' {
    if (event.status === 'cancelled') return 'cancelled';
    return isEventClosed(event, now) ? 'past' : 'scheduled';
}

// The pick shows only while it is eligible: on sale, listed and not started.
const isEligiblePick = (event: EventRecord, now: Date): boolean =>
    event.pick === true &&
    event.status === 'on_sale' &&
    event.visibility === 'public' &&
    event.startsAt.getTime() >= now.getTime();

export function toPublicEvent(event: EventRecord, now: Date) {
    const tiers = [...(event.tiers ?? [])]
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
        .map(toPublicTier);
    const buyable = tiers.filter((tier) => !tier.onRequest);
    return {
        id: String(event._id),
        title: event.title,
        acts: event.acts ?? [],
        headliner: event.headliner ?? undefined,
        presentedBy: event.presentedBy ?? undefined,
        description: event.description ?? undefined,
        startsAt: event.startsAt.toISOString(),
        doorsAt: iso(event.gatesAt),
        doorsLabel: event.doorsLabel ?? undefined,
        organiser: event.organiser ?? undefined,
        organiserName: event.organiserName ?? undefined,
        venue: event.venue.label,
        venueName: event.venue.name ?? undefined,
        venueAddress: event.venue.address ?? undefined,
        venueDetail: event.venue.detail ?? undefined,
        city: event.venue.city,
        category: event.category ?? undefined,
        admission: event.admission ?? undefined,
        status: publicStatus(event, now),
        pick: isEligiblePick(event, now),
        featured: event.featured ?? false,
        tagline: event.tagline ?? undefined,
        ageLimit: event.ageLimit ?? undefined,
        weather: event.weather ?? undefined,
        lineup: event.lineup
            ? {
                  headliner: event.lineup.headliner ?? undefined,
                  members: event.lineup.members ?? [],
              }
            : undefined,
        guestsNote: event.guestsNote ?? undefined,
        faq: event.faq ?? [],
        photoId: event.photoId ?? undefined,
        photoCredit: event.photoCredit ?? undefined,
        vipHeadline: event.vipHeadline ?? undefined,
        vipNotIncluded: event.vipNotIncluded ?? [],
        vipStory: event.vipStory ?? [],
        soldOut: buyable.length > 0 && buyable.every((tier) => tier.soldOut),
        tiers,
    };
}

export type PublicEvent = ReturnType<typeof toPublicEvent>;
