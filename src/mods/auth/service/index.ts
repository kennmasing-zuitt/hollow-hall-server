import { requestPasswordReset } from './passwordReset/requestPasswordReset.js';
import { resetPassword } from './passwordReset/resetPassword.js';
import { endAllUserSessions } from './session/endAllUserSessions.js';
import { endSession } from './session/endSession.js';
import { startUserSession } from './session/startUserSession.js';
import { lookup } from './lookup.js';
import { register } from './register.js';
import { signIn } from './signIn.js';

export const authService = {
    lookup,
    register,
    requestPasswordReset,
    resetPassword,
    signIn,
    startUserSession,
    endSession,
    endAllUserSessions,
};
