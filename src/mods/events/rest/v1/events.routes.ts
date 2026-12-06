import { Router } from 'express';
import { validate } from '../../../../core/middleware/validate.js';
import { eventsController } from './controllers/index.js';
import { SearchQuery } from './dto/searchQuery.dto.js';
import { EVENTS_PATHS } from './paths.js';

// Public and read-only: no session is needed. Static paths first, so `/search` and `/pick` are
// never taken for an id (the start-up route check enforces the order).
export const eventsRouter = Router();
eventsRouter.get(EVENTS_PATHS.list, eventsController.listUpcoming);
eventsRouter.get(
    EVENTS_PATHS.search,
    validate(SearchQuery, 'query'),
    eventsController.searchEvents,
);
eventsRouter.get(EVENTS_PATHS.pick, eventsController.getPick);
eventsRouter.get(EVENTS_PATHS.byId, eventsController.getEvent);
