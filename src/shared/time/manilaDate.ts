// The Asia/Manila calendar day (UTC+8, no daylight saving) as YYMMDD, the date part of the
// HHB-/HHE-/HHP- references. No date library: Intl does the work.
const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: '2-digit',
    month: '2-digit',
    day: '2-digit',
});

export function manilaYYMMDD(at: Date): string {
    const parts = formatter.formatToParts(at);
    const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
    return `${part('year')}${part('month')}${part('day')}`;
}
