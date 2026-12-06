import type { InferSchemaType, Require_id } from 'mongoose';
import type { HOLD_STATUSES, HoldSchema } from './hold.model.js';

export type HoldStatus = (typeof HOLD_STATUSES)[number];

// A hold as the repositories return it (lean: a plain object, never a Mongoose document).
export type HoldRecord = Require_id<InferSchemaType<typeof HoldSchema>>;
// A hold line as it is written (a plain object: the stored type is a Mongoose subdocument)
export interface OrderLineRecord {
    tierId: string;
    name: string;
    qty: number;
    unitPriceCentavos: number;
    inclusions: string[];
}
