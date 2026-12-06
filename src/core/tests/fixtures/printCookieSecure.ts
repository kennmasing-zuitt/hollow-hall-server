// Child process for cookieSecureDefault.test.ts: prints the SESSION_COOKIE_SECURE setting.
import { env } from '../../config/env.js';

process.stdout.write(`secure=${String(env.SESSION_COOKIE_SECURE)}\n`);
