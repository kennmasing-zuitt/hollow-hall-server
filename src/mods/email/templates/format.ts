// Text helpers shared by the email templates.

// Whole pesos with thousands separators and two decimals, by integer math (no float rounding).
export function formatPesos(centavos: number): string {
    if (!Number.isSafeInteger(centavos) || centavos < 0) {
        throw new RangeError('centavos must be a non-negative integer');
    }
    const whole = Math.floor(centavos / 100)
        .toString()
        .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return `₱${whole}.${(centavos % 100).toString().padStart(2, '0')}`;
}

const MANILA_DATE_TIME = new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    dateStyle: 'long',
    timeStyle: 'short',
});

// Calendar day and time as the client shows them (Asia/Manila). Newer ICU data puts a narrow
// no-break space before AM/PM: turn every such space into a plain one.
export function formatManila(instant: Date): string {
    if (Number.isNaN(instant.getTime())) throw new RangeError('invalid date');
    return `${MANILA_DATE_TIME.format(instant).replace(/\s/g, ' ')} (Asia/Manila)`;
}

// Header text must stay on one line.
export function oneLine(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
}
