import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import session from 'express-session';
import type { Store } from 'express-session';
import { mods as productMods } from '../../mods/index.js';
import type { AppModule } from '../../shared/shared.types.js';
import { errorHandler } from '../middleware/errorHandler.js';
import { notFound } from '../middleware/notFound.js';
import { corsOptions } from '../config/cors.js';
import { env } from '../config/env.js';
import { validatePaymentConfig } from '../config/payments.js';
import { sessionOptions, validateSessionConfig } from '../config/session.js';
import { createSessionStore } from '../session/store.js';
import { requireCsrf } from '../middleware/csrf.js';
import { originGuard } from '../middleware/originGuard.js';
import { apiLimiter } from '../middleware/rateLimit.js';
import { requestId } from '../middleware/requestId.js';
import { requestLogger } from '../middleware/requestLogger.js';
import { unsupportedVersion } from '../middleware/unsupportedVersion.js';
import { API_BASE } from '../config/api.js';
import { resolveMounts, validateModules } from './mountRoutes.js';

// Tests pass `mods` to mount extra modules (for example the example template) and may pass a
// session store.
export function createApp({
    mods = productMods,
    sessionStore,
}: { mods?: AppModule[]; sessionStore?: Store } = {}): express.Express {
    // Fail at start-up, before anything is mounted
    validateSessionConfig();
    validatePaymentConfig();
    validateModules(mods);

    const app = express();
    app.disable('x-powered-by');
    if (env.TRUST_PROXY > 0) {
        app.set('trust proxy', env.TRUST_PROXY);
    }
    app.use(requestId);
    app.use(requestLogger);
    app.use(helmet());
    app.use(cors(corsOptions));
    app.use(originGuard);
    app.use(express.json({ limit: '1mb' }));

    // Health check
    app.get('/health', (_req, res) => {
        res.json({ status: 'ok' });
    });

    // Under /api only: rate limit, then the session, then the CSRF check on every write
    app.use(API_BASE, apiLimiter);
    app.use(API_BASE, session(sessionOptions(sessionStore ?? createSessionStore())));
    app.use(API_BASE, requireCsrf);

    // REST routes from each module; a module without a v2 router is served by its v1 router
    for (const { path, router } of resolveMounts(mods)) {
        app.use(path, router);
    }
    app.use(`${API_BASE}/:version`, unsupportedVersion);

    app.use(notFound);
    app.use(errorHandler);
    return app;
}
