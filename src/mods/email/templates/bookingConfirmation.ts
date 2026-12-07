import type { BookingConfirmationData, RenderedEmail } from '../email.types.js';
import { formatManila, formatPesos, oneLine } from './format.js';

// Built only from the fields of BookingConfirmationData: nothing else on the input is read, so a
// booking object that also carries the QR secret cannot leak it.
export function renderBookingConfirmation(data: BookingConfirmationData): RenderedEmail {
    const { venue } = data;
    const lines = data.lines.map(
        (line) =>
            `  ${line.quantity} x ${line.tierName} at ${formatPesos(line.unitPriceCentavos)} each`,
    );
    return {
        subject: oneLine(`Booking confirmed: ${data.eventTitle} (${data.bookingRef})`),
        text: [
            `Hi ${data.firstName},`,
            '',
            `Your booking ${data.bookingRef} is confirmed.`,
            '',
            `Event: ${data.eventTitle}`,
            `When: ${formatManila(data.startsAt)}`,
            `Where: ${venue.name}, ${venue.address}, ${venue.city}`,
            ...(venue.detail ? [`Note: ${venue.detail}`] : []),
            '',
            'Tickets:',
            ...lines,
            `Total paid: ${formatPesos(data.totalCentavos)}`,
            '',
            `Your ticket: ${data.ticketUrl}`,
            'Open My Bookings in Hollow Hall to see your ticket QR code. We do not send it by email.',
            '',
            'Hollow Hall',
        ].join('\n'),
    };
}
