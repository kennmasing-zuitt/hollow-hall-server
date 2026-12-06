import { ConflictError, NotFoundError, NotReadyError } from '../../../../shared/errors/AppError.js';
import type { EventRecord } from '../../db/event.types.js';
import { eventsRepository } from '../../db/repository/index.js';
import { publishProblems } from './readiness.js';
import { validateChanges } from './validateChanges.js';

const ATTEMPTS = 3;

// Puts a draft on sale. An event that is already on sale is returned as it is (publishing twice
// is safe). A cancelled one is 409. Anything missing is a 422 `problems` list. The write checks
// that the event is the one that was read, so an edit made in between is not published unseen.
export const publishEvent = async (id: string, now: Date = new Date()): Promise<EventRecord> => {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
        const stored = await eventsRepository.findById(id);
        if (!stored) throw new NotFoundError('Event not found.');
        if (stored.status === 'cancelled') {
            throw new ConflictError('A cancelled event cannot be published.');
        }
        if (stored.status === 'on_sale') return stored;

        const problems = publishProblems(stored, now);
        if (problems.length > 0) throw new NotReadyError(problems);
        // The model's own rules, as a second check
        await validateChanges(
            stored,
            { set: {}, unset: [] },
            {
                status: 'on_sale',
                everything: true,
            },
        ).catch((err: unknown) => {
            const errors = (err as { errors?: Record<string, string> }).errors;
            if (errors) throw new NotReadyError(Object.values(errors));
            throw err;
        });

        if (await eventsRepository.publish(id, stored.updatedAt)) {
            const published = await eventsRepository.findById(id);
            if (published) return published;
        }
    }
    throw new ConflictError('This event changed; reload and try again.');
};
