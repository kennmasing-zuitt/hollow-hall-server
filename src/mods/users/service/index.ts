import { create } from './create.js';
import { existsByEmail } from './existsByEmail.js';
import { findByEmail } from './findByEmail.js';
import { findCredentialsByEmail } from './findCredentialsByEmail.js';
import { findById } from './findById.js';
import { fullName } from './fullName.js';
import { setPasswordHash } from './setPasswordHash.js';
import { setRole } from './setRole.js';

export const usersService = {
    create,
    existsByEmail,
    findByEmail,
    findCredentialsByEmail,
    findById,
    fullName,
    setPasswordHash,
    setRole,
};
