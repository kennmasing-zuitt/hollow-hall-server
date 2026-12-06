import type { Request, Response } from 'express';
import { eventsService } from '../../../service/index.js';
import { toPublicEvent } from '../dto/publicEvent.dto.js';
import type { SearchQueryInput } from '../dto/searchQuery.dto.js';

export const searchEvents = async (req: Request, res: Response): Promise<void> => {
    const now = new Date();
    // `validate(SearchQuery, 'query')` ran before this
    const { items, ...rest } = await eventsService.searchEvents(
        req.validatedQuery as SearchQueryInput,
        now,
    );
    res.json({ ...rest, items: items.map((event) => toPublicEvent(event, now)) });
};
