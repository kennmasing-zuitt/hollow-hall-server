// Turns anything that was thrown into a small, safe log value. The message is never copied:
// messages from the database, a provider or user input can hold secrets or personal data.
// What stays: the error name, a stable code, the HTTP status, and up to 10 file:line frames.

export interface SafeError {
    name: string;
    code?: string | number;
    status?: number;
    type?: string;
    frames?: string[];
}

const MAX_FRAMES = 10;
// Names and codes are only kept when they look like identifiers (EADDRINUSE, VALIDATION_ERROR).
const IDENTIFIER = /^[A-Za-z0-9_.-]{1,64}$/;
// `at fn (file:line:col)` or `at file:line:col`
const FRAME_LOCATION = /(?:\(|\s)((?:file:\/\/)?[^\s()]+:\d+):\d+\)?$/;

function frames(err: Error): string[] {
    const stack = typeof err.stack === 'string' ? err.stack : '';
    // The message can span lines and look like a frame, so take it out before reading frames.
    const withoutMessage = err.message ? stack.split(err.message).join('') : stack;
    const out: string[] = [];
    for (const line of withoutMessage.split('\n')) {
        if (!/^\s*at\s/.test(line)) continue;
        const location = FRAME_LOCATION.exec(line.trimEnd());
        if (location?.[1]) out.push(location[1]);
        if (out.length >= MAX_FRAMES) break;
    }
    return out;
}

export function safeError(err: unknown): SafeError {
    if (!(err instanceof Error)) {
        return { name: 'NonError', type: err === null ? 'null' : typeof err };
    }
    const { code, status } = err as { code?: unknown; status?: unknown };
    const result: SafeError = { name: IDENTIFIER.test(err.name) ? err.name : 'Error' };
    if (typeof code === 'string' && IDENTIFIER.test(code)) result.code = code;
    else if (typeof code === 'number' && Number.isInteger(code)) result.code = code;
    if (typeof status === 'number' && Number.isInteger(status)) result.status = status;
    const where = frames(err);
    if (where.length) result.frames = where;
    return result;
}
