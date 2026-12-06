import { findOwnedById } from './findOwnedById.js';
import { insertHold } from './insertHold.js';
import { transitionHold } from './transitionHold.js';

export type { NewHold } from './insertHold.js';

export const holdsRepository = {
    findOwnedById,
    insertHold,
    transitionHold,
};
