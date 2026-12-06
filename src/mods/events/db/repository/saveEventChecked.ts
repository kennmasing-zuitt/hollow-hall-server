import type { ClientSession } from 'mongoose';
import { EventModel } from '../event.model.js';
import type { EventRecord } from '../event.types.js';

export interface EventChanges {
    set: Record<string, unknown>;
    unset: string[];
}

// Optimistic write: it lands only when the event is not cancelled and every tier still has the
// `remaining` and `sold` the caller read. A hold (EBS-61) or another admin changing a tier in
// between makes the filter miss, and the caller reads again. Returns false when nothing matched.
export const saveEventChecked = async (
    seen: EventRecord,
    { set, unset }: EventChanges,
    session?: ClientSession,
): Promise<boolean> => {
    const tiers = seen.tiers ?? [];
    const result = await EventModel.updateOne(
        {
            _id: seen._id,
            status: { $ne: 'cancelled' },
            tiers: {
                $size: tiers.length,
                ...(tiers.length > 0
                    ? {
                          $all: tiers.map((tier) => ({
                              $elemMatch: {
                                  id: tier.id,
                                  sold: tier.sold ?? 0,
                                  remaining: tier.remaining ?? null,
                              },
                          })),
                      }
                    : {}),
            },
        },
        {
            ...(Object.keys(set).length > 0 ? { $set: set } : {}),
            ...(unset.length > 0
                ? { $unset: Object.fromEntries(unset.map((path) => [path, 1])) }
                : {}),
        },
        { session, runValidators: false },
    );
    return result.matchedCount === 1;
};
