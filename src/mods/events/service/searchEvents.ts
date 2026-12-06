import type { EventRecord } from '../db/event.types.js';
import { eventsRepository } from '../db/repository/index.js';
import {
    inPriceBand,
    inWhen,
    matchesQuery,
    rank,
    SORTERS,
    type PriceBand,
    type Sort,
    type When,
} from './search/filters.js';
import { paginate, type Page } from './search/paginate.js';

// The most upcoming listed events one search reads. Text and price filters run on this set
// (the ERD has no accent-free text index). TODO(EBS-58): move to a search index if Hollow Hall
// ever lists more upcoming events than this.
export const MAX_SEARCH_CANDIDATES = 1000;

// What a search asks for. The route's DTO has already checked every value.
export interface SearchParams {
    q?: string;
    when: When;
    date?: string;
    venue?: string;
    price?: PriceBand;
    category?: string;
    sort: Sort;
    page: number;
}

export interface SearchResult extends Page<EventRecord> {
    venues: string[];
    categories: string[];
}

// Upcoming listed events that match every filter: the pick first, then the chosen sort,
// cancelled events last. Venue and category are matched in the database; the facet lists
// ignore the filters, so the client can always offer every venue and category.
export async function searchEvents(query: SearchParams, now: Date): Promise<SearchResult> {
    const [candidates, facets] = await Promise.all([
        eventsRepository.listUpcomingListed({
            now,
            category: query.category,
            venueLabel: query.venue,
            limit: MAX_SEARCH_CANDIDATES,
        }),
        eventsRepository.listFacets(now),
    ]);
    const order = SORTERS[query.sort];
    const found = candidates
        .filter(
            (event) =>
                matchesQuery(event, query.q ?? '') &&
                inWhen(event, query.when, query.date, now) &&
                inPriceBand(event, query.price),
        )
        .sort((a, b) => rank(a) - rank(b) || order(a, b));
    return { ...paginate(found, query.page), ...facets };
}
