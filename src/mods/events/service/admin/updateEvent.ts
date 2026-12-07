import { withTransaction } from '../../../../core/db/withTransaction.js';
import { ConflictError, NotFoundError } from '../../../../shared/errors/AppError.js';
import type { EventRecord } from '../../db/event.types.js';
import { eventsRepository } from '../../db/repository/index.js';
import type { EventPatchData } from './input.types.js';
import { runEventTimesSavedHook } from './eventSavedHook.js';
import { buildChanges } from './buildChanges.js';
import { validateChanges } from './validateChanges.js';

const ATTEMPTS = 5;
const MONGO_DUPLICATE_KEY = 11000;
const isDuplicateKey = (err: unknown): boolean =>
    (err as { code?: unknown } | null)?.code === MONGO_DUPLICATE_KEY;

// Saves the fields the admin sent. Never changes the status. One transaction reads the event,
// checks the change, takes the pick from any other event, and writes with a stock check (a hold
// or another edit in between makes the write miss and the loop reads again). A second pick
// written at the same moment hits the unique index; that run is repeated too.
export const updateEvent = async (
    id: string,
    patch: EventPatchData,
    now: Date = new Date(),
): Promise<EventRecord> => {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
        try {
            const saved = await withTransaction(async (session) => {
                const stored = await eventsRepository.findById(id, session);
                if (!stored) throw new NotFoundError('Event not found.');
                if (stored.status === 'cancelled') {
                    throw new ConflictError('A cancelled event cannot be changed.');
                }
                const changes = buildChanges(stored, patch, now);
                if (Object.keys(changes.set).length + changes.unset.length === 0) {
                    return stored;
                }
                await validateChanges(stored, changes);
                if (changes.takesPick) await eventsRepository.clearPick(id, session);
                const written = await eventsRepository.saveEventChecked(stored, changes, session);
                if (!written) return null;
                const saved = await eventsRepository.findById(id, session);
                // A moved start or tier times can cut holds short (EBS-105): same transaction.
                // A draft has no holds (and may have no start yet).
                if (
                    saved &&
                    saved.status !== 'draft' &&
                    ('startsAt' in changes.set || 'tiers' in changes.set)
                ) {
                    await runEventTimesSavedHook(saved, session);
                }
                return saved;
            });
            if (saved) return saved;
        } catch (err) {
            if (!isDuplicateKey(err)) throw err;
        }
    }
    throw new ConflictError('This event changed; reload and try again.');
};
