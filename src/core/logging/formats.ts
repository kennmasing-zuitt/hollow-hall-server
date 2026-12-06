import type { Writable } from 'node:stream';
import winston from 'winston';
import { requestContext } from '../requestContext.js';
import { redact, redactField, scrubString } from './redact.js';

const { combine, timestamp, json, colorize, printf } = winston.format;

// Copies the current request's ID onto every log entry (if inside a request)
const addRequestId = winston.format((info) => {
    const store = requestContext.getStore();
    if (store) info.requestId = store.requestId;
    return info;
});

const LEVEL_AND_TIME = new Set(['level', 'timestamp']);
const TEXT_FIELDS = new Set(['message', 'requestId']);

// The one place where log entries are cleaned. Every key of the entry goes through `redact`
// (key lists, whole-payload keys, text scrubbing, cycles, depth, size) except the level and time.
export const redactFormat = winston.format((info) => {
    for (const key of Object.keys(info)) {
        if (LEVEL_AND_TIME.has(key)) continue;
        const value: unknown = info[key];
        if (TEXT_FIELDS.has(key)) {
            info[key] = typeof value === 'string' ? scrubString(value) : redact(value);
        } else {
            info[key] = redactField(key, value);
        }
    }
    return info;
});

const devFormat = combine(
    addRequestId(),
    redactFormat(),
    colorize(),
    timestamp({ format: 'HH:mm:ss' }),
    printf(({ timestamp, level, message, requestId, ...meta }) => {
        const reqId = requestId ? ` [${String(requestId).slice(0, 8)}]` : '';
        const extra = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
        return `${String(timestamp)} ${level}${reqId}: ${String(message)}${extra}`;
    }),
);

const prodFormat = combine(addRequestId(), redactFormat(), timestamp(), json());

export interface AppLoggerOptions {
    production: boolean;
    level: string;
    // Tests pass a stream to read the formatted output; the default is the console.
    stream?: Writable;
}

export function createAppLogger({ production, level, stream }: AppLoggerOptions): winston.Logger {
    return winston.createLogger({
        level,
        format: production ? prodFormat : devFormat,
        transports: [
            stream ? new winston.transports.Stream({ stream }) : new winston.transports.Console(),
        ],
    });
}
