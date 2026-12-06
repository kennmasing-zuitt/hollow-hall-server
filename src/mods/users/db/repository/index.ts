import { create } from './create.js';
import { findByEmail } from './findByEmail.js';
import { setRoles } from './setRoles.js';

export const usersRepository = {
    create,
    findByEmail,
    setRoles,
};
