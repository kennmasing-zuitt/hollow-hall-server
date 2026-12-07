import { centavosToPesos } from '../../../../../shared/money.js';
import type { BookingRecord } from '../../../db/booking.types.js';

// The admin export (API page "Booking and reference contracts"): one row per booking line, these
// 12 columns in this order. The row is built field by field (an allow-list, never a copy of the
// document), so the QR secret, the user and payment ids and the refund's keys cannot get in.
export const CSV_COLUMNS = [
    'Booking',
    'Buyer name',
    'Buyer email',
    'Event',
    'Event date (PHT)',
    'Tier',
    'Qty',
    'Unit price (PHP)',
    'Line total (PHP)',
    'Booking total (PHP)',
    'Status',
    'Booked at (PHT)',
] as const;

const STATUS_LABELS: Record<BookingRecord['status'], string> = {
    pending: 'Pending',
    confirmed: 'Confirmed',
    failed: 'Failed',
    cancelled: 'Cancelled',
};

const PHT_OFFSET_MS = 8 * 60 * 60 * 1000; // Asia/Manila is UTC+8 all year

// "2026-12-02 14:05" in Manila time
export const phtStamp = (at: Date): string =>
    new Date(at.getTime() + PHT_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ');

// "hollow-hall-bookings-2026-12-02.csv" (the Manila day)
export const bookingsCsvFilename = (now: Date): string =>
    `hollow-hall-bookings-${phtStamp(now).slice(0, 10)}.csv`;

// One CSV cell (RFC 4180). A cell that starts with = + - @ (or a tab or a return) would run as a
// formula in a spreadsheet, so it gets a ' in front. Quotes are needed for , " and line breaks.
export function cell(value: string | number): string {
    let text = String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// Plain peso number: 2500 -> "2500", 2500.5 -> "2500.50"
const pesos = (centavos: number): string => {
    const amount = centavosToPesos(centavos);
    return Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
};

const line = (cells: (string | number)[]): string => `${cells.map(cell).join(',')}\r\n`;

export const csvHeader = (): string => line([...CSV_COLUMNS]);

// The rows of one booking, each ended by CRLF. The booking total is only on the first line.
export function bookingCsvRows(booking: BookingRecord): string {
    return booking.items
        .map((item, index) =>
            line([
                booking.ref,
                booking.name,
                booking.email,
                booking.event.title,
                phtStamp(booking.event.startsAt),
                item.name,
                item.qty,
                pesos(item.unitPriceCentavos),
                pesos(item.unitPriceCentavos * item.qty),
                index === 0 ? pesos(booking.totalCentavos) : '',
                STATUS_LABELS[booking.status],
                phtStamp(booking.createdAt),
            ]),
        )
        .join('');
}
