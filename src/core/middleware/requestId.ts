// src/core/middleware/requestId.ts
import { randomUUID } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { requestContext } from '../requestContext.js';

// A client may send its own ID to follow a request across systems. Only a short, plain value is
// kept: anything else (line breaks, long text, secrets) would go into every log line.
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{1,64}$/;

export function requestId(req: Request, res: Response, next: NextFunction): void {
    const sent = req.get('x-request-id');
    const id = sent !== undefined && SAFE_REQUEST_ID.test(sent) ? sent : randomUUID();
    res.setHeader('X-Request-Id', id);
    requestContext.run({ requestId: id }, next);
}
