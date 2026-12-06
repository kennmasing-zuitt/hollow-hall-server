import type { EventRecord } from '../../db/event.types.js';
import { eventsRepository } from '../../db/repository/index.js';

// An empty draft to fill in step by step: no title, date, venue or tiers; on sale at once when
// published (`goLive` unset), listed (public). The switches match the editor's defaults.
export const createDraft = async (): Promise<EventRecord> =>
    eventsRepository.insertDraft({
        title: '',
        visibility: 'public',
        goodToKnow: { idRequired: false, filmed: true, parking: true, pwd: true },
    });
