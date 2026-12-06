import { claimPasswordReset } from './claimPasswordReset.js';
import { createPasswordReset } from './createPasswordReset.js';
import { deleteOpenResetsExcept } from './deleteOpenResetsExcept.js';
import { deleteUserSessions } from './deleteUserSessions.js';
import { findResetByTokenHash } from './findResetByTokenHash.js';

export const authRepository = {
    claimPasswordReset,
    createPasswordReset,
    deleteOpenResetsExcept,
    deleteUserSessions,
    findResetByTokenHash,
};
