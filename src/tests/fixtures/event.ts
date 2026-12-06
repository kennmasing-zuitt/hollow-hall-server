import mongoose from 'mongoose';
import { newId, type ObjectId } from './ids.js';

export type VenueDoc = {
    label: string;
    name?: string;
    address?: string;
    detail?: string;
    city: string;
};

export type TierDoc = {
    id: string;
    name: string;
    type: 'ga' | 'vip' | 'enquire';
    priceCentavos: number | null;
    quantity: number | null;
    sold: number;
    remaining: number | null;
    sortOrder: number;
    inclusions: string[];
    // Optional: what a test sets only when it checks that rule
    salesStartAt?: Date;
    salesEndAt?: Date;
    waitlist?: boolean;
    description?: string;
    benefits?: string[];
    includesAdmission?: boolean;
    boxes?: number;
    booked?: number;
    maxParty?: number;
    ageRule?: string;
    releaseLabel?: string;
};

// An event as stored (ERD v7 `events`), reduced to what tests need.
export type EventDoc = {
    _id: ObjectId;
    title: string;
    acts: string[];
    description: string;
    startsAt: Date;
    gatesAt: Date;
    venue: VenueDoc;
    category: string;
    status: 'draft' | 'on_sale' | 'cancelled';
    visibility: 'public' | 'unlisted';
    pick: boolean;
    featured: boolean;
    // Optional: set only by tests that check these public fields
    tagline?: string;
    doorsLabel?: string;
    organiser?: string;
    photoId?: string;
    tiers: TierDoc[];
    createdAt: Date;
    updatedAt: Date;
};

const DAY_MS = 24 * 60 * 60 * 1000;

// Builders refuse a shape the API could never store, so a test cannot pass on a broken fixture.
export function assertTier(tier: TierDoc): void {
    if (tier.type === 'enquire') return; // enquiry tiers have no price or stock
    const { priceCentavos: price, quantity, remaining } = tier;
    if (price === null || !Number.isSafeInteger(price) || price <= 0) {
        throw new Error(`Tier "${tier.id}": price must be a whole number of centavos above 0`);
    }
    if (quantity === null || !Number.isInteger(quantity) || quantity < 1 || quantity > 100_000) {
        throw new Error(`Tier "${tier.id}": quantity must be a whole number from 1 to 100000`);
    }
    if (remaining === null || !Number.isInteger(remaining) || remaining < 0) {
        throw new Error(`Tier "${tier.id}": remaining cannot be below 0`);
    }
    if (remaining > quantity) throw new Error(`Tier "${tier.id}": remaining is above quantity`);
    if (tier.sold < 0 || tier.sold + remaining > quantity) {
        throw new Error(`Tier "${tier.id}": sold + remaining is above quantity`);
    }
}

export function buildTier(overrides: Partial<TierDoc> = {}): TierDoc {
    const quantity = overrides.quantity === undefined ? 100 : overrides.quantity;
    const sold = overrides.sold ?? 0;
    const tier: TierDoc = {
        id: 'ga',
        name: 'General Admission',
        type: 'ga',
        priceCentavos: 150_000,
        quantity,
        sold,
        // Nothing held yet: what is not sold is available
        remaining: quantity === null ? null : quantity - sold,
        sortOrder: 1,
        inclusions: [],
        ...overrides,
    };
    assertTier(tier);
    return tier;
}

export function buildEvent(overrides: Partial<EventDoc> = {}): EventDoc {
    const now = new Date();
    const startsAt = overrides.startsAt ?? new Date(now.getTime() + 30 * DAY_MS);
    const event: EventDoc = {
        _id: newId(),
        title: 'Hollow Hall Live',
        acts: ['The Hollows'],
        description: 'One night at the hall.',
        startsAt,
        gatesAt: new Date(startsAt.getTime() - 2 * 60 * 60 * 1000),
        venue: {
            label: 'SMDC Festival Grounds, Parañaque',
            name: 'SMDC Festival Grounds',
            address: 'Parañaque City',
            detail: 'Shuttle from the mall',
            city: 'Parañaque',
        },
        category: 'Bands',
        status: 'on_sale',
        visibility: 'public',
        pick: false,
        featured: false,
        tiers: [buildTier()],
        createdAt: now,
        updatedAt: now,
        ...overrides,
    };
    event.tiers.forEach(assertTier);
    return event;
}

export async function insertEvent(overrides: Partial<EventDoc> = {}): Promise<EventDoc> {
    const doc = buildEvent(overrides);
    await mongoose.connection.collection('events').insertOne({ ...doc });
    return doc;
}
