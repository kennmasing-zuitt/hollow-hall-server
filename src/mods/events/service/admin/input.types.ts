import type { TierType, Visibility } from '../../db/event.types.js';

// What the admin services accept: the DTOs (rest/v1/dto/admin) check and shape the request into
// these, and a type check there keeps the two in step. Money is whole centavos, instants are Dates,
// `null` clears an optional value. Services never import from rest/.

export interface TierInputData {
    id?: string;
    name: string;
    type: TierType;
    priceCentavos?: number | null;
    quantity?: number | null;
    salesStartAt?: Date | null;
    salesEndAt?: Date | null;
    description?: string;
    benefits?: string[];
    inclusions?: string[];
    summary?: string[];
    includesAdmission?: boolean;
    waitlist?: boolean;
    ageRule?: string;
    releaseLabel?: string;
    entryNote?: string;
    maxParty?: number | null;
    boxes?: number | null;
    photoId?: string;
}

export interface VenuePatch {
    label?: string;
    name?: string;
    address?: string;
    detail?: string;
    city?: string;
}

export interface EventPatchData {
    title?: string;
    headliner?: string;
    presentedBy?: string;
    description?: string;
    acts?: string[];
    startsAt?: Date | null;
    gatesAt?: Date | null;
    doorsLabel?: string;
    organiser?: string;
    organiserName?: string;
    category?: string;
    admission?: string;
    visibility?: Visibility;
    pick?: boolean;
    tagline?: string;
    ageLimit?: string;
    weather?: string;
    goodToKnow?: { idRequired?: boolean; filmed?: boolean; parking?: boolean; pwd?: boolean };
    lineup?: { headliner?: string; members?: string[] };
    guestsNote?: string;
    faq?: { q: string; a: string }[];
    photoId?: string;
    photoCredit?: string;
    vipHeadline?: string;
    vipNotIncluded?: string[];
    // null = go live at once
    goLive?: Date | null;
    salesStartAt?: Date | null;
    venue?: VenuePatch;
    tiers?: TierInputData[];
}
