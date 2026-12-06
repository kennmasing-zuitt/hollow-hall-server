import mongoose from 'mongoose';
import { ValidationError } from '../../../../shared/errors/AppError.js';
import { EventModel } from '../../db/event.model.js';
import type { EventRecord } from '../../db/event.types.js';
import type { EventChanges } from '../../db/repository/index.js';

// Storage paths the client does not know are named by the field it sends (as the Zod errors are)
const PUBLIC_KEYS: Record<string, string> = {
    'venue.label': 'venue',
    'venue.name': 'venueName',
    'venue.address': 'venueAddress',
    'venue.detail': 'venueDetail',
    'venue.city': 'city',
};
const publicKey = (path: string): string =>
    PUBLIC_KEYS[path] ?? path.replace(/^(tiers\.\d+\.)priceCentavos$/, '$1price');

// Runs the model's validators on the event as it would be after the write, so the Mongoose
// schema stays the one source of storage rules (limits, tier rules, category list, required
// fields once the status is not draft). An edit checks the paths it changes plus the cross-field
// rules, so an older event with another category is not refused for an unrelated edit; publishing
// (`everything`) checks the whole event. Throws a 422 with one message per path.
export async function validateChanges(
    stored: EventRecord,
    { set, unset }: EventChanges,
    {
        status = stored.status,
        everything = false,
    }: {
        status?: EventRecord['status'];
        everything?: boolean;
    } = {},
): Promise<void> {
    const doc = EventModel.hydrate(stored);
    for (const [path, value] of Object.entries(set)) doc.set(path, value);
    for (const path of unset) doc.set(path, undefined);
    if (status !== stored.status) doc.set('status', status);
    // Mongoose drops errors on paths that were not modified. Doors and sales end are checked
    // against the start, so a changed start (or doors, or tiers) on a published event must
    // also check them; a draft may stay half done until it is published.
    if (
        !everything &&
        status !== 'draft' &&
        ('startsAt' in set || 'gatesAt' in set || 'tiers' in set)
    ) {
        doc.markModified('gatesAt');
        for (const index of doc.tiers.keys()) doc.markModified(`tiers.${index}.salesEndAt`);
    }
    try {
        await doc.validate(undefined, { validateModifiedOnly: !everything });
    } catch (err) {
        if (!(err instanceof mongoose.Error.ValidationError)) throw err;
        const errors: Record<string, string> = {};
        for (const [path, problem] of Object.entries(err.errors)) {
            errors[publicKey(path)] = problem.message;
        }
        throw new ValidationError(errors);
    }
}
