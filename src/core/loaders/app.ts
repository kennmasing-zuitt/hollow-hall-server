import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { mods as productMods } from '../../mods/index.js';
import type { AppModule } from '../../shared/shared.types.js';
import { errorHandler } from '../middleware/errorHandler.js';
import { notFound } from '../middleware/notFound.js';
import { corsOptions } from '../config/cors.js';
import { env } from '../config/env.js';
import { apiLimiter } from '../middleware/rateLimit.js';
import { requestId } from '../middleware/requestId.js';
import { requestLogger } from '../middleware/requestLogger.js';
import { unsupportedVersion } from '../middleware/unsupportedVersion.js';
import { API_BASE } from '../config/api.js';
import { resolveMounts, validateModules } from './mountRoutes.js';

// Tests pass `mods` to mount extra modules (for example the example template).
export function createApp({ mods = productMods }: { mods?: AppModule[] } = {}): express.Express {
    // Fails at start-up, before anything is mounted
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
    app.use(express.json({ limit: '1mb' }));

    // Health check
    app.get('/health', (_req, res) => {
        res.json({ status: 'ok' });
    });

    app.use(API_BASE, apiLimiter);

    // REST routes from each module; a module without a v2 router is served by its v1 router
    for (const { path, router } of resolveMounts(mods)) {
        app.use(path, router);
    }
    app.use(`${API_BASE}/:version`, unsupportedVersion);

    app.use(notFound);
    app.use(errorHandler);
    return app;
}
