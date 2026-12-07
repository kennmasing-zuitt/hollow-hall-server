import { centavosToPesos } from '../../../../../shared/money.js';
import type { BookingRecord } from '../../../db/booking.types.js';
import { METHOD_LABELS, toBookingLines, type BookingLineView } from './booking.dto.js';

// One row of the admin Bookings page, in the shape of the client mock's `toAdminBooking`
// (src/mocks/adminBookings.js) plus every tier line (`items`). Pesos. Never the QR code, the
// secret, the user, hold or payment ids, or the refund's provider id and key.
export interface AdminBookingRowView {
    ref: string;
    status: BookingRecord['status'];
    name: string;
    email: string;
    event: { id: string; title: string; startsAt: Date; venue: string };
    tier: { name: string; vip: boolean };
    items: BookingLineView[];
    qty: number;
    total: number;
    payment: { method: string; ref: string; verifiedAt: Date };
    createdAt: Date;
}

export function toAdminBookingRow(booking: BookingRecord): AdminBookingRowView {
    const first = booking.items[0];
    if (!first) throw new Error(`Booking ${booking.ref} has no lines`);
    return {
        ref: booking.ref,
        status: booking.status,
        name: booking.name,
        email: booking.email,
        event: {
            id: String(booking.event.id),
            title: booking.event.title,
            startsAt: booking.event.startsAt,
            venue: booking.event.venue.label,
        },
        tier: { name: first.name, vip: first.type === 'vip' },
        items: toBookingLines(booking),
        qty: booking.qty,
        total: centavosToPesos(booking.totalCentavos),
        payment: {
            method: METHOD_LABELS[booking.payment.method],
            ref: booking.payment.ref,
            verifiedAt: booking.payment.verifiedAt,
        },
        createdAt: booking.createdAt,
    };
}
