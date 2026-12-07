import { model, Schema } from 'mongoose';

// ERD v7 `events`. The venue is one embedded object, never a `venues` collection. Prices are whole
// centavos. A draft may be blank (the admin fills it in step by step); title, start time and venue
// are required once the status is not `draft` (EBS-59). Publish readiness (tier count, future
// start) stays with the admin service.

export const EVENT_STATUSES = ['draft', 'on_sale', 'cancelled'] as const;
export const VISIBILITIES = ['public', 'unlisted'] as const;
export const TIER_TYPES = ['ga', 'vip', 'enquire'] as const;

// The ERD says "fixed list" without values. These come from the client Home chips ("Free" left
// out: there are no free events). Confirmed 2026-12-07 (EBS-105).
export const EVENT_CATEGORIES = ['P-Pop', 'OPM', 'Bands', 'Comedy', 'Festivals'] as const;

export const MAX_TIERS = 5;
export const MAX_QUANTITY = 100_000;

const isWholeCentavos = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value);

// Label and city are checked in EventSchema's pre-validate: they are required only after a draft.
const VenueSchema = new Schema(
    {
        label: { type: String, trim: true, maxlength: 120 },
        name: { type: String, trim: true, maxlength: 120 },
        address: { type: String, trim: true, maxlength: 200 },
        detail: { type: String, trim: true, maxlength: 200 },
        city: { type: String, trim: true, maxlength: 60 },
    },
    { _id: false },
);

const TierSchema = new Schema(
    {
        id: { type: String, trim: true, required: true, minlength: 1, maxlength: 40 },
        name: { type: String, trim: true, required: true, minlength: 1, maxlength: 60 },
        type: { type: String, enum: TIER_TYPES, required: true },
        // null for an enquiry tier ("price on request")
        priceCentavos: { type: Number, default: null },
        quantity: { type: Number, default: null },
        sold: { type: Number, default: 0, min: 0 },
        remaining: { type: Number, default: null },
        salesStartAt: { type: Date },
        salesEndAt: { type: Date },
        sortOrder: { type: Number, default: 0 },
        description: { type: String, trim: true, maxlength: 300 },
        benefits: { type: [{ type: String, trim: true, maxlength: 120 }], default: [] },
        inclusions: { type: [{ type: String, trim: true, maxlength: 120 }], default: [] },
        summary: { type: [{ type: String, trim: true, maxlength: 120 }], default: [] },
        includesAdmission: { type: Boolean, default: false },
        // Set by an admin only. There is no buyer waitlist (no endpoint, no collection).
        waitlist: { type: Boolean, default: false },
        ageRule: { type: String, trim: true, maxlength: 80 },
        releaseLabel: { type: String, trim: true, maxlength: 40 },
        entryNote: { type: String, trim: true, maxlength: 200 },
        maxParty: { type: Number, min: 1, max: 6 },
        boxes: { type: Number, min: 0 },
        booked: { type: Number, min: 0 },
        photoId: { type: String, trim: true, maxlength: 80 },
    },
    { _id: false },
);

TierSchema.pre('validate', function () {
    if (this.salesStartAt && this.salesEndAt && this.salesEndAt <= this.salesStartAt) {
        this.invalidate('salesEndAt', 'Sales must end after they start.');
    }
    if (this.type === 'enquire') {
        // An enquiry tier has no price and no stock
        if (this.priceCentavos != null)
            this.invalidate('priceCentavos', 'An enquiry tier has no price.');
        return;
    }
    if (!isWholeCentavos(this.priceCentavos) || this.priceCentavos <= 0) {
        this.invalidate('priceCentavos', 'Price must be a whole number of centavos above 0.');
    }
    const { quantity, remaining } = this;
    if (!isWholeCentavos(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
        this.invalidate('quantity', `Quantity must be a whole number from 1 to ${MAX_QUANTITY}.`);
        return;
    }
    if (typeof this.sold === 'number' && quantity < this.sold) {
        this.invalidate('quantity', 'Quantity cannot be below the tickets sold.');
    }
    if (!isWholeCentavos(remaining) || remaining < 0 || remaining > quantity) {
        this.invalidate('remaining', 'Remaining must be a whole number from 0 to the quantity.');
    }
});

const FaqSchema = new Schema(
    {
        q: { type: String, trim: true, required: true, maxlength: 200 },
        a: { type: String, trim: true, required: true, maxlength: 600 },
    },
    { _id: false },
);

const VipStepSchema = new Schema(
    {
        time: { type: String, trim: true, maxlength: 20 },
        title: { type: String, trim: true, maxlength: 120 },
        caption: { type: String, trim: true, maxlength: 80 },
        text: { type: String, trim: true, maxlength: 400 },
        photoId: { type: String, trim: true, maxlength: 80 },
    },
    { _id: false },
);

const shortList = (max: number, length: number) => ({
    type: [{ type: String, trim: true, maxlength: length }],
    default: [],
    validate: {
        validator: (value: unknown[]) => value.length <= max,
        message: `Use ${max} items or fewer.`,
    },
});

// Everything but a draft must be complete.
function isPublished(this: { status?: string }): boolean {
    return this.status !== 'draft';
}

export const EventSchema = new Schema(
    {
        title: { type: String, trim: true, default: '', required: isPublished, maxlength: 120 },
        acts: shortList(12, 60),
        headliner: { type: String, trim: true, maxlength: 80 },
        presentedBy: { type: String, trim: true, maxlength: 120 },
        description: { type: String, trim: true, maxlength: 200 },
        startsAt: { type: Date, required: [isPublished, 'Set the start time.'] },
        // When the admin last changed `startsAt` of an on-sale event. Private: never in an API
        // response. It only widens the buyer's cancel window after a reschedule (EBS-105, 1C).
        // TODO(EBS-105): not in the approved ERD v7; the lead adds it to the ERD.
        rescheduledAt: { type: Date },
        // Public `doorsAt`
        gatesAt: { type: Date },
        doorsLabel: { type: String, trim: true, maxlength: 40 },
        organiser: { type: String, trim: true, maxlength: 120 },
        organiserName: { type: String, trim: true, maxlength: 80 },
        venue: { type: VenueSchema, required: isPublished },
        category: {
            type: String,
            trim: true,
            maxlength: 60,
            // A validator, not `enum`: the stored type stays `string` (older events may hold
            // another value, and the public filters read it as text).
            validate: {
                validator: (value: string) =>
                    (EVENT_CATEGORIES as readonly string[]).includes(value),
                message: `Choose one of: ${EVENT_CATEGORIES.join(', ')}.`,
            },
        },
        admission: { type: String, trim: true, maxlength: 120 },
        status: { type: String, enum: EVENT_STATUSES, default: 'draft' },
        visibility: { type: String, enum: VISIBILITIES, default: 'public' },
        pick: { type: Boolean, default: false },
        featured: { type: Boolean, default: false },
        tagline: { type: String, trim: true, maxlength: 120 },
        goLive: { type: Date },
        salesStartAt: { type: Date },
        ageLimit: { type: String, trim: true, maxlength: 40 },
        weather: { type: String, trim: true, maxlength: 120 },
        goodToKnow: {
            type: new Schema(
                {
                    idRequired: { type: Boolean },
                    filmed: { type: Boolean },
                    parking: { type: Boolean },
                    pwd: { type: Boolean },
                },
                { _id: false },
            ),
        },
        lineup: {
            type: new Schema(
                {
                    headliner: { type: String, trim: true, maxlength: 80 },
                    members: shortList(12, 60),
                },
                { _id: false },
            ),
        },
        guestsNote: { type: String, trim: true, maxlength: 120 },
        faq: {
            type: [FaqSchema],
            default: [],
            validate: { validator: (v: unknown[]) => v.length <= 10, message: 'Use 10 or fewer.' },
        },
        photoId: { type: String, trim: true, maxlength: 80 },
        photoCredit: { type: String, trim: true, maxlength: 120 },
        vipHeadline: { type: String, trim: true, maxlength: 200 },
        vipNotIncluded: shortList(12, 120),
        vipStory: { type: [VipStepSchema], default: [] },
        tiers: {
            type: [TierSchema],
            default: [],
            validate: [
                {
                    validator: (v: unknown[]) => v.length <= MAX_TIERS,
                    message: `Use ${MAX_TIERS} tiers or fewer.`,
                },
                {
                    validator: (v: { id: string }[]) =>
                        new Set(v.map((t) => t.id)).size === v.length,
                    message: 'Tier ids must be unique within the event.',
                },
            ],
        },
    },
    { collection: 'events', timestamps: true },
);

EventSchema.pre('validate', function () {
    if (this.gatesAt && this.startsAt && this.gatesAt.getTime() >= this.startsAt.getTime()) {
        this.invalidate('gatesAt', 'Gates must open before the event starts.');
    }
    if (this.status !== 'draft') {
        if (!this.venue?.label) this.invalidate('venue.label', 'Enter the venue.');
        if (!this.venue?.city) this.invalidate('venue.city', 'Enter the city.');
    }
    for (const [index, tier] of this.tiers.entries()) {
        if (
            tier.salesEndAt &&
            this.startsAt &&
            tier.salesEndAt.getTime() > this.startsAt.getTime()
        ) {
            this.invalidate(`tiers.${index}.salesEndAt`, 'Sales must end before the event starts.');
        }
    }
});

export const EventModel = model('Event', EventSchema);
