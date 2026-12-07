import { commitStock, releaseSold, reserveStock, returnStock } from './changeStock.js';
import { clearPick } from './clearPick.js';
import { findById } from './findById.js';
import { findCancelTimes } from './findCancelTimes.js';
import { findCurrentPick } from './findCurrentPick.js';
import { findPublicById } from './findPublicById.js';
import { findSummaries } from './findSummaries.js';
import { insertDraft } from './insertDraft.js';
import { listAdmin } from './listAdmin.js';
import { listCancelledIds } from './listCancelledIds.js';
import { listFacets } from './listFacets.js';
import { listUpcomingListed } from './listUpcomingListed.js';
import { markCancelled } from './markCancelled.js';
import { publish } from './publish.js';
import { saveEventChecked } from './saveEventChecked.js';

export type { StockLine } from './changeStock.js';
export type { AdminGroup, AdminPage, ListAdminFilter } from './listAdmin.js';
export type { EventCancelTimes } from './findCancelTimes.js';
export type { EventChanges } from './saveEventChecked.js';

export const eventsRepository = {
    clearPick,
    commitStock,
    findById,
    findCancelTimes,
    findCurrentPick,
    findPublicById,
    findSummaries,
    insertDraft,
    listAdmin,
    listCancelledIds,
    listFacets,
    listUpcomingListed,
    markCancelled,
    publish,
    releaseSold,
    reserveStock,
    returnStock,
    saveEventChecked,
};
