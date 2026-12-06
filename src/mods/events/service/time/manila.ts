// Calendar days in Asia/Manila (UTC+8, no daylight saving). No date library: Intl does the work.
const DAY_MS = 24 * 60 * 60 * 1000;

const dayFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
});

// Whole days since 1970-01-01 for the Manila calendar day of `value`.
export function manilaDay(value: Date): number {
    const parts: Record<string, string> = {};
    for (const { type, value: text } of dayFormatter.formatToParts(value)) parts[type] = text;
    return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / DAY_MS;
}

// The day number of a "YYYY-MM-DD" text, or null when it is not a real calendar date.
export function dayFromIso(text: string): number | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (!match) return null;
    const [year, month, day] = match.slice(1).map(Number) as [number, number, number];
    const ms = Date.UTC(year, month - 1, day);
    const check = new Date(ms);
    if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
    return ms / DAY_MS;
}
