import type { ClientSession } from 'mongoose';
import { EventModel } from '../event.model.js';
import type { EventRecord } from '../event.types.js';

// An empty draft: no title, no date, no venue, no tiers. The defaults come from the model.
export const insertDraft = async (
    fields: Partial<EventRecord>,
    session?: ClientSession,
): Promise<EventRecord> => {
    const [doc] = await EventModel.create([{ ...fields, status: 'draft' }], { session });
    return (doc as NonNullable<typeof doc>).toObject() as unknown as EventRecord;
};
