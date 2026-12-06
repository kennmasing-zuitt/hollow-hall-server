// Central redaction for everything that reaches the log. `redact` returns a new value and never
// changes its input. It fails closed: a key on the lists is hidden, whatever the value is.
import { safeError } from './safeError.js';

export const REDACTED = '[REDACTED]';

export interface RedactOptions {
    maxDepth?: number;
    maxArray?: number;
    maxString?: number;
}

const DEFAULTS = { maxDepth: 6, maxArray: 50, maxString: 2000 };

// Matched after lower-casing and removing `-` and `_`, so `Set-Cookie` and `x_csrf_token` hit.
const SENSITIVE_KEYS = new Set([
    'passwordhash',
    'cookie',
    'setcookie',
    'authorization',
    'csrf',
    'csrftoken',
    'xcsrftoken',
    'secret',
    'apikey',
    'secretkey',
    'publickey',
    'sessionid',
    'sid',
    'session',
    'qr',
    'cardnumber',
    'card',
    'cvc',
    'cvv',
    'expmonth',
    'expyear',
    'pin',
    'otp',
    'mobile',
    'phone',
    'email',
    'firstname',
    'lastname',
    'address',
    'smtppass',
    'pass',
    'reseturl',
]);

// Whole payloads: never walked, because one field inside can be a secret nobody listed.
const PAYLOAD_KEYS = new Set([
    'headers',
    'rawheaders',
    'body',
    'query',
    'payload',
    'profile',
    'enquiry',
    'details',
    'stack', // a raw stack starts with the error message
]);

const normalizeKey = (key: string): string => key.toLowerCase().replace(/[-_]/g, '');

// A key that contains one of these is hidden too (newPassword, confirmPassword, accessToken,
// clientSecret, cookies, x-csrf).
const SENSITIVE_PARTS = [
    'password',
    'passwd',
    'token',
    'secret',
    'cookie',
    'csrf',
    'authorization',
];

export function isSensitiveKey(key: string): boolean {
    const k = normalizeKey(key);
    return (
        SENSITIVE_KEYS.has(k) ||
        PAYLOAD_KEYS.has(k) ||
        SENSITIVE_PARTS.some((part) => k.includes(part))
    );
}

const STRING_RULES: [RegExp, string][] = [
    [/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, REDACTED],
    [/HHB1:[^\s"'`]+/g, REDACTED],
    [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, `Bearer ${REDACTED}`],
    [/\b(?:sk|pk)_[A-Za-z0-9_]{6,}/g, REDACTED],
    [/mongodb(\+srv)?:\/\/[^\s@/]+@/gi, `mongodb$1://${REDACTED}@`],
    [/\b(hh\.sid|connect\.sid)=[^;\s,"']+/g, `$1=${REDACTED}`],
];

export function scrubString(text: string): string {
    let out = text;
    for (const [pattern, replacement] of STRING_RULES) out = out.replace(pattern, replacement);
    return out;
}

type Limits = typeof DEFAULTS;

function cutString(text: string, limits: Limits): string {
    const scrubbed = scrubString(text);
    return scrubbed.length > limits.maxString
        ? `${scrubbed.slice(0, limits.maxString)}[+${scrubbed.length - limits.maxString} chars]`
        : scrubbed;
}

function setKey(target: Record<string, unknown>, key: string, value: unknown): void {
    // `target[key] =` with "__proto__" would change the prototype instead of adding a key.
    Object.defineProperty(target, key, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
    });
}

function walkEntries(
    entries: Iterable<[string, unknown]>,
    depth: number,
    limits: Limits,
    seen: WeakSet<object>,
): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of entries) {
        if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
            continue;
        }
        setKey(out, key, isSensitiveKey(key) ? REDACTED : walk(value, depth + 1, limits, seen));
    }
    return out;
}

function walk(value: unknown, depth: number, limits: Limits, seen: WeakSet<object>): unknown {
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
    if (typeof value === 'string') return cutString(value, limits);
    if (typeof value === 'bigint') return value.toString();
    if (typeof value !== 'object') return undefined; // functions, symbols, undefined

    if (value instanceof Error) return safeError(value);
    if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? '[Invalid Date]' : value.toISOString();
    }
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return '[Binary]';
    if (seen.has(value)) return '[Circular]';
    if (depth > limits.maxDepth) return '[Truncated]';

    seen.add(value); // only the current path counts, so a shared (not circular) object is fine
    try {
        if (Array.isArray(value)) {
            const items = value
                .slice(0, limits.maxArray)
                .map((item) => walk(item, depth + 1, limits, seen))
                .filter((item) => item !== undefined);
            if (value.length > limits.maxArray) {
                items.push(`[+${value.length - limits.maxArray} more]`);
            }
            return items;
        }
        if (value instanceof Set) return walk([...value], depth, limits, seen);
        if (value instanceof Map) {
            const entries = [...value.entries()].map(([k, v]): [string, unknown] => [String(k), v]);
            return walkEntries(entries, depth, limits, seen);
        }
        return walkEntries(Object.entries(value), depth, limits, seen);
    } finally {
        seen.delete(value);
    }
}

function limitsFrom(opts: RedactOptions): Limits {
    return { ...DEFAULTS, ...opts };
}

export function redact(value: unknown, opts: RedactOptions = {}): unknown {
    return walk(value, 0, limitsFrom(opts), new WeakSet());
}

// One named field of a log entry (the key itself can be the sensitive part).
export function redactField(key: string, value: unknown, opts: RedactOptions = {}): unknown {
    if (value === undefined) return undefined;
    return isSensitiveKey(key) ? REDACTED : redact(value, opts);
}
