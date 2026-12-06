import type { NextFunction, Request, Response } from 'express';
import { isApiVersion } from '../config/api.js';

// Mounted on `${API_BASE}/:version` after every module router. A path that looks like a version
// (`v3`, `v99`) but is not in API_VERSIONS gets its own 404; the requested version is not echoed.
// Anything else (`/api/foo`, `/api/v1/nope`) falls through to the generic notFound.
export function unsupportedVersion(req: Request, res: Response, next: NextFunction): void {
    const { version } = req.params;
    if (typeof version === 'string' && /^v\d+$/.test(version) && !isApiVersion(version)) {
        res.status(404).json({ message: 'Unsupported API version.' });
        return;
    }
    next();
}
