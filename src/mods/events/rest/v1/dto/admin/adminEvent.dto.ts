import type { EventRecord, TierRecord } from '../../../../db/event.types.js';
import { isEventClosed } from '../../../../service/availability.js';
import { centavosToPesos } from '../../../../../../shared/money.js';

// The admin shape the client mocks use (src/mocks/adminEvents.js): flat venue fields, pesos, blank
// text as "", a blank instant as "", and numbers the server works out. Never sent: priceCentavos,
// remaining, qrSecret or any stored id of another collection.
// `bookingCount` and `gross` come from the confirmed bookings (frozen totals), not from the tiers.
// `refundedCount` and `refunded` come from the event-cancel refunds (EBS-67, decision 4A):
// refundedCount = bookings whose refund was STARTED (intent recorded), not provider-confirmed;
// refunded = the event is cancelled, no confirmed booking is left and no such refund is still
// `pending` or `failed`. The status flip alone never makes it true.
// TODO(EBS-68): each tier's enquiries is 0 until enquiries exist.

const iso = (value: Date | null | undefined): string => value?.toISOString() ?? '';

export type AdminStatus = 'draft' | 'on_sale' | 'past' | 'cancelled';

// An on-sale event whose show has started is "past"
export const adminStatus = (event: EventRecord, now: Date): AdminStatus =>
    event.status === 'on_sale' && isEventClosed(event, now) ? 'past' : event.status;

// The pick shows only while it is eligible: on sale, listed and not started
export const isEligiblePick = (event: EventRecord, now: Date): boolean =>
    event.pick === true &&
    event.status === 'on_sale' &&
    event.visibility === 'public' &&
    event.startsAt?.getTime() >= now.getTime();

export function toAdminTier(tier: TierRecord) {
    return {
        id: tier.id,
        name: tier.name,
        type: tier.type,
        price: tier.priceCentavos == null ? null : centavosToPesos(tier.priceCentavos),
        quantity: tier.quantity ?? null,
        sold: tier.sold ?? 0,
        salesStartAt: tier.salesStartAt?.toISOString() ?? null,
        salesEndAt: tier.salesEndAt?.toISOString() ?? null,
        sortOrder: tier.sortOrder ?? 0,
        description: tier.description ?? '',
        benefits: tier.benefits ?? [],
        inclusions: tier.inclusions ?? [],
        summary: tier.summary ?? [],
        includesAdmission: tier.includesAdmission ?? false,
        waitlist: tier.waitlist ?? false,
        ageRule: tier.ageRule ?? '',
        releaseLabel: tier.releaseLabel ?? '',
        entryNote: tier.entryNote ?? '',
        maxParty: tier.maxParty ?? null,
        boxes: tier.boxes ?? null,
        booked: tier.booked ?? 0,
        enquiries: 0,
        photoId: tier.photoId ?? '',
    };
}

// What the confirmed bookings of the event add up to (the bookings service's `eventTotals`).
// Gross is never worked out from the tier prices: a price edit after a sale must not change it.
export interface AdminSales {
    bookingCount: number;
    grossCentavos: number;
}

const NO_SALES: AdminSales = { bookingCount: 0, grossCentavos: 0 };

// The event-cancel refunds of a cancelled event (the bookings service's `eventRefundTotals`)
export interface AdminRefunds {
    startedCount: number;
    openCount: number;
}

const NO_REFUNDS: AdminRefunds = { startedCount: 0, openCount: 0 };

// Capacity and sold come from the tiers; an enquiry tier has no stock or price.
function totals(tiers: TierRecord[]): { capacity: number; sold: number } {
    let capacity = 0;
    let sold = 0;
    for (const tier of tiers) {
        if (tier.type === 'enquire') continue;
        capacity += tier.quantity ?? 0;
        sold += tier.sold ?? 0;
    }
    return { capacity, sold };
}

export function toAdminEvent(
    event: EventRecord,
    now: Date,
    sales: AdminSales = NO_SALES,
    refunds: AdminRefunds = NO_REFUNDS,
) {
    const tiers = [...(event.tiers ?? [])].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    const { capacity, sold } = totals(tiers);
    const venue = event.venue ?? {};
    return {
        id: String(event._id),
        title: event.title ?? '',
        headliner: event.headliner ?? '',
        presentedBy: event.presentedBy ?? '',
        description: event.description ?? '',
        acts: event.acts ?? [],
        startsAt: iso(event.startsAt),
        gatesAt: iso(event.gatesAt),
        doorsLabel: event.doorsLabel ?? '',
        organiser: event.organiser ?? '',
        organiserName: event.organiserName ?? '',
        venue: venue.label ?? '',
        venueName: venue.name ?? '',
        venueAddress: venue.address ?? '',
        venueDetail: venue.detail ?? '',
        city: venue.city ?? '',
        category: event.category ?? '',
        admission: event.admission ?? '',
        status: adminStatus(event, now),
        visibility: event.visibility,
        pick: isEligiblePick(event, now),
        featured: event.featured ?? false,
        tagline: event.tagline ?? '',
        ageLimit: event.ageLimit ?? '',
        weather: event.weather ?? '',
        goodToKnow: event.goodToKnow ?? {},
        lineup: { headliner: event.lineup?.headliner ?? '', members: event.lineup?.members ?? [] },
        guestsNote: event.guestsNote ?? '',
        faq: event.faq ?? [],
        photoId: event.photoId ?? '',
        photoCredit: event.photoCredit ?? '',
        vipHeadline: event.vipHeadline ?? '',
        vipNotIncluded: event.vipNotIncluded ?? [],
        goLive: event.goLive ? event.goLive.toISOString() : 'now',
        salesStartAt: event.salesStartAt?.toISOString() ?? null,
        capacity,
        sold,
        gross: centavosToPesos(sales.grossCentavos),
        refunded:
            event.status === 'cancelled' && sales.bookingCount === 0 && refunds.openCount === 0,
        bookingCount: sales.bookingCount,
        refundedCount: refunds.startedCount,
        createdAt: iso(event.createdAt),
        updatedAt: iso(event.updatedAt),
        tiers: tiers.map(toAdminTier),
    };
}

export type AdminEvent = ReturnType<typeof toAdminEvent>;
