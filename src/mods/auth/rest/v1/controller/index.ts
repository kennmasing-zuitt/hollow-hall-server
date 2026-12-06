import { csrf } from './csrf.js';
import { lookup } from './lookup.js';
import { me } from './me.js';
import { register } from './register.js';
import { signIn } from './signIn.js';
import { signOut } from './signOut.js';

export const authController = {
    csrf,
    lookup,
    me,
    register,
    signIn,
    signOut,
};
