import { csrf } from './csrf.js';
import { forgotPassword } from './forgotPassword.js';
import { lookup } from './lookup.js';
import { me } from './me.js';
import { register } from './register.js';
import { resetPassword } from './resetPassword.js';
import { signIn } from './signIn.js';
import { signOut } from './signOut.js';

export const authController = {
    csrf,
    forgotPassword,
    lookup,
    me,
    register,
    resetPassword,
    signIn,
    signOut,
};
