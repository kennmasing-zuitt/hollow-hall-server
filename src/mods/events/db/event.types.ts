import type { InferSchemaType, Require_id } from 'mongoose';
import type { EventSchema, EVENT_STATUSES, TIER_TYPES, VISIBILITIES } from './event.model.js';

export type EventStatus = (typeof EVENT_STATUSES)[number];
export type Visibility = (typeof VISIBILITIES)[number];
export type TierType = (typeof TIER_TYPES)[number];

type StoredEvent = Require_id<InferSchemaType<typeof EventSchema>>;

// An event as the repositories return it (lean: a plain object, no Mongoose document).
// A draft can lack `startsAt` and `venue` (and have an empty `title`): the model requires them
// for every other status, so the type says they are there. Only the admin code reads drafts and
// it checks them (see adminEvent.dto.ts); public reads never return a draft.
export type EventRecord = Omit<StoredEvent, 'startsAt' | 'venue' | 'title'> & {
    title: string;
    startsAt: Date;
    venue: NonNullable<StoredEvent['venue']>;
};
export type TierRecord = EventRecord['tiers'][number];

// Just enough of an event to show it inside another record (title, start and venue)
export type EventSummary = Pick<EventRecord, '_id' | 'title' | 'startsAt' | 'venue'>;
