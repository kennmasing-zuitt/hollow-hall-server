import { endAllUserSessions } from './session/endAllUserSessions.js';
import { endSession } from './session/endSession.js';
import { startUserSession } from './session/startUserSession.js';
import { lookup } from './lookup.js';
import { register } from './register.js';
import { signIn } from './signIn.js';

export const authService = {
    lookup,
    register,
    signIn,
    startUserSession,
    endSession,
    endAllUserSessions,
};
