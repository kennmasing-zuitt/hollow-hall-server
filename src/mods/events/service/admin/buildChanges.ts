import { ValidationError } from '../../../../shared/errors/AppError.js';
import { MAX_TIERS } from '../../db/event.model.js';
import type { EventChanges } from '../../db/repository/index.js';
import type { EventRecord } from '../../db/event.types.js';
import type { EventPatchData } from './input.types.js';
import { mergeTiers } from './mergeTiers.js';

// Plain fields copied as they are. "" or null clears an optional one; a title stays a string.
const COPIED = [
    'title',
    'headliner',
    'presentedBy',
    'description',
    'acts',
    'doorsLabel',
    'organiser',
    'organiserName',
    'category',
    'admission',
    'visibility',
    'tagline',
    'ageLimit',
    'weather',
    'guestsNote',
    'faq',
    'photoId',
    'photoCredit',
    'vipHeadline',
    'vipNotIncluded',
] as const;
const DATES = ['startsAt', 'gatesAt', 'goLive', 'salesStartAt'] as const;
const VENUE_KEYS = ['label', 'name', 'address', 'detail', 'city'] as const;

export interface BuiltChanges extends EventChanges {
    // This write makes the event the pick: every other pick is cleared in the same transaction
    takesPick: boolean;
}

const cleared = (value: unknown): boolean => value === null || value === '';

// The write for one PATCH: what to $set and $unset, from the stored event and the checked input.
// Never the whole body: only fields the DTO knows reach the database. Dates the admin sets must
// be in the future; tiers go through mergeTiers (stable ids, server-owned stock).
export function buildChanges(stored: EventRecord, patch: EventPatchData, now: Date): BuiltChanges {
    const set: Record<string, unknown> = {};
    const unset: string[] = [];
    const errors: Record<string, string> = {};

    for (const key of COPIED) {
        const value = patch[key];
        if (value === undefined) continue;
        if (key !== 'title' && cleared(value)) unset.push(key);
        else set[key] = value;
    }
    let startChanged = false;
    for (const key of DATES) {
        const value = patch[key];
        if (value === undefined) continue;
        if (value === null) unset.push(key);
        else {
            // Only a changed time must be in the future: a form that sends the stored value back
            // (an event that has started, a draft whose date passed) is not refused for it.
            const changed = value.getTime() !== stored[key]?.getTime();
            if (
                changed &&
                (key === 'startsAt' || key === 'gatesAt') &&
                value.getTime() <= now.getTime()
            ) {
                errors[key] = 'Pick a time in the future.';
            }
            if (changed && key === 'startsAt') startChanged = true;
            set[key] = value;
        }
    }
    // A moved start of an on-sale event opens a longer cancel window (EBS-105). A draft has no
    // buyers, and a form that sends the same time back changes nothing.
    if (startChanged && stored.status === 'on_sale') set.rescheduledAt = now;
    if (patch.goodToKnow) set.goodToKnow = { ...stored.goodToKnow, ...patch.goodToKnow };
    if (patch.lineup) set.lineup = { ...stored.lineup, ...patch.lineup };
    for (const key of VENUE_KEYS) {
        const value = patch.venue?.[key];
        if (value === undefined) continue;
        if (value === '') unset.push(`venue.${key}`);
        else set[`venue.${key}`] = value;
    }

    // Pick of the week: only a published, listed event that has not started
    const visibility = patch.visibility ?? stored.visibility;
    const startsAt = patch.startsAt === undefined ? stored.startsAt : patch.startsAt;
    let pick = stored.pick === true;
    if (patch.pick !== undefined) pick = patch.pick;
    if (patch.pick === true) {
        const eligible =
            stored.status === 'on_sale' &&
            visibility === 'public' &&
            startsAt != null &&
            startsAt.getTime() >= now.getTime();
        if (!eligible) {
            errors.pick = 'Only a published, listed event that has not started can be the pick.';
        }
    }
    // An unlisted event cannot hold the pick: it is cleared in the same write
    if (visibility === 'unlisted') pick = false;
    if (pick !== (stored.pick === true)) set.pick = pick;

    if (patch.tiers) {
        // Once published, an event keeps 1-5 tiers (the draft may be empty until publish)
        if (stored.status !== 'draft' && patch.tiers.length < 1) {
            errors.tiers = 'Add at least one ticket tier.';
        } else if (stored.status !== 'draft' && patch.tiers.length > MAX_TIERS) {
            errors.tiers = `Use ${MAX_TIERS} tiers or fewer.`;
        }
        set.tiers = mergeTiers(stored.tiers ?? [], patch.tiers);
    }

    if (Object.keys(errors).length > 0) throw new ValidationError(errors);
    return { set, unset, takesPick: pick && patch.pick === true };
}
