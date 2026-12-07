import { cancelEvent } from './cancelEvent.js';
import { createDraft } from './createDraft.js';
import { getAdminEvent } from './getAdminEvent.js';
import { getAdminPick } from './getAdminPick.js';
import { listAdminEvents } from './listAdminEvents.js';
import { publishEvent } from './publishEvent.js';
import { updateEvent } from './updateEvent.js';

export const adminEventsController = {
    cancelEvent,
    createDraft,
    getAdminEvent,
    getAdminPick,
    listAdminEvents,
    publishEvent,
    updateEvent,
};
