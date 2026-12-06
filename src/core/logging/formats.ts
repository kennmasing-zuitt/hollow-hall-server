import type { Writable } from 'node:stream';
import winston from 'winston';
import { requestContext } from '../requestContext.js';
import { redact, redactField, scrubString } from './redact.js';
import { safeError } from './safeError.js';

const { combine, timestamp, json, colorize, printf } = winston.format;

// Copies the current request's ID onto every log entry (if inside a request)
const addRequestId = winston.format((info) => {
    const store = requestContext.getStore();
    if (store) info.requestId = store.requestId;
    return info;
});

const LEVEL_AND_TIME = new Set(['level', 'timestamp']);
const TEXT_FIELDS = new Set(['message', 'requestId']);

const ERROR_MESSAGE = 'Error';
// The symbols winston (through triple-beam) puts on every entry; Symbol.for gives the same ones.
const LEVEL = Symbol.for('level');
const SPLAT = Symbol.for('splat');

// `logger.error(err)`: winston makes the Error itself the entry, and its message is not an own
// key, so the key loop would never see it. Build a plain entry with only the safe error summary.
function entryFromError(
    info: winston.Logform.TransformableInfo,
): winston.Logform.TransformableInfo {
    const entry: winston.Logform.TransformableInfo = {
        level: info.level,
        message: ERROR_MESSAGE,
        error: safeError(info),
    };
    if (info.requestId !== undefined) entry.requestId = info.requestId;
    entry[LEVEL] = info[LEVEL];
    return entry;
}

// `logger.error('text', err)`: winston appends err.message to the text, copies err.stack and the
// own enumerable keys of err onto the entry. Undo that and keep only the safe error summary.
function cleanSplatError(info: winston.Logform.TransformableInfo): void {
    const splat: unknown = info[SPLAT];
    if (!Array.isArray(splat)) return;
    const err: unknown = splat.find((item): item is Error => item instanceof Error);
    if (!(err instanceof Error)) return;
    if (splat[0] === err) {
        if (err.message && typeof info.message === 'string') {
            const suffix = ` ${err.message}`;
            if (info.message.endsWith(suffix)) info.message = info.message.slice(0, -suffix.length);
        }
        for (const key of Object.keys(err)) {
            if (!LEVEL_AND_TIME.has(key) && !TEXT_FIELDS.has(key)) delete info[key];
        }
        delete info.stack;
    }
    if (info.error === undefined) info.error = safeError(err);
}

// The one place where log entries are cleaned. Every key of the entry goes through `redact`
// (key lists, whole-payload keys, text scrubbing, cycles, depth, size) except the level and time.
export const redactFormat = winston.format((original) => {
    let info = original;
    if (info instanceof Error) info = entryFromError(info);
    else cleanSplatError(info);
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
