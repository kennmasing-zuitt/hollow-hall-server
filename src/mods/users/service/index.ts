import { create } from './create.js';
import { findByEmail } from './findByEmail.js';
import { findById } from './findById.js';
import { setRoles } from './setRoles.js';

export const usersService = {
    create,
    findByEmail,
    findById,
    setRoles,
};
