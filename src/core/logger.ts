import { env } from './config/env.js';
import { createAppLogger } from './logging/formats.js';

// Every call site uses this logger. Its format redacts each entry (see logging/redact.ts).
export const logger = createAppLogger({ production: env.isProduction, level: env.LOG_LEVEL });
