import type { InferSchemaType, Require_id } from 'mongoose';
import type { ENQUIRY_STATUSES, EnquirySchema, OCCASIONS } from './enquiry.model.js';

export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number];
export type Occasion = (typeof OCCASIONS)[number];

// An enquiry as the repositories return it (lean: a plain object, never a Mongoose document)
export type EnquiryRecord = Require_id<InferSchemaType<typeof EnquirySchema>>;
