import { clearPick } from './clearPick.js';
import { findById } from './findById.js';
import { findCurrentPick } from './findCurrentPick.js';
import { findPublicById } from './findPublicById.js';
import { insertDraft } from './insertDraft.js';
import { listAdmin } from './listAdmin.js';
import { listFacets } from './listFacets.js';
import { listUpcomingListed } from './listUpcomingListed.js';
import { publish } from './publish.js';
import { saveEventChecked } from './saveEventChecked.js';

export type { AdminGroup, AdminPage, ListAdminFilter } from './listAdmin.js';
export type { EventChanges } from './saveEventChecked.js';

export const eventsRepository = {
    clearPick,
    findById,
    findCurrentPick,
    findPublicById,
    insertDraft,
    listAdmin,
    listFacets,
    listUpcomingListed,
    publish,
    saveEventChecked,
};
