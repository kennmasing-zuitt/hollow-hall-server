import type { InferSchemaType, Require_id } from 'mongoose';
import type { EventSchema, EVENT_STATUSES, TIER_TYPES, VISIBILITIES } from './event.model.js';

export type EventStatus = (typeof EVENT_STATUSES)[number];
export type Visibility = (typeof VISIBILITIES)[number];
export type TierType = (typeof TIER_TYPES)[number];

// An event as the repositories return it (lean: a plain object, no Mongoose document)
export type EventRecord = Require_id<InferSchemaType<typeof EventSchema>>;
export type TierRecord = EventRecord['tiers'][number];
