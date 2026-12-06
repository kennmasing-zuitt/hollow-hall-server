import { create } from './create.js';
import { existsByEmail } from './existsByEmail.js';
import { findByEmail } from './findByEmail.js';
import { findCredentialsByEmail } from './findCredentialsByEmail.js';
import { findById } from './findById.js';
import { setRole } from './setRole.js';

export const usersRepository = {
    create,
    existsByEmail,
    findByEmail,
    findCredentialsByEmail,
    findById,
    setRole,
};
