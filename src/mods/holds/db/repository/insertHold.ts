import type { ClientSession } from 'mongoose';
import { HoldModel } from '../hold.model.js';
import type { HoldRecord, OrderLineRecord } from '../hold.types.js';

export type NewHold = Omit<HoldRecord, '_id' | 'createdAt' | 'endedAt' | 'status' | 'items'> & {
    items: OrderLineRecord[];
};

// A new hold is always `active`. The model checks the order (1 to 6 tickets, the sum of the
// lines) before it writes.
export const insertHold = async (fields: NewHold, session: ClientSession): Promise<HoldRecord> => {
    const [doc] = await HoldModel.create([{ ...fields, status: 'active' }], { session });
    return (doc as NonNullable<typeof doc>).toObject() as unknown as HoldRecord;
};
