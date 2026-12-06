import { endAllUserSessions } from './session/endAllUserSessions.js';
import { endSession } from './session/endSession.js';
import { startUserSession } from './session/startUserSession.js';
import { register } from './register.js';

export const authService = {
    register,
    startUserSession,
    endSession,
    endAllUserSessions,
};
