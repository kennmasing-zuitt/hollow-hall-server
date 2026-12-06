import type { ClientSession } from 'mongoose';
import { EventModel } from '../event.model.js';
import { listedUpcoming } from './filters.js';

export interface Facets {
    venues: string[];
    categories: string[];
}

// The venue labels and categories of every listed upcoming event, for the search filters.
export const listFacets = async (now: Date, session?: ClientSession): Promise<Facets> => {
    const filter = listedUpcoming(now);
    const [venues, categories] = await Promise.all([
        EventModel.distinct('venue.label', filter).session(session ?? null),
        EventModel.distinct('category', filter).session(session ?? null),
    ]);
    const clean = (values: unknown[]): string[] =>
        values.filter((v): v is string => typeof v === 'string' && v !== '').sort();
    return { venues: clean(venues), categories: clean(categories) };
};
