import { centavosToPesos } from '../../../../../shared/money.js';
import type { BookingRecord } from '../../../db/booking.types.js';
import { cancelUntil } from '../../../service/cancelCutoff.js';

// The public booking, in the shape of the client mock's `present()` (src/mocks/bookings.js):
// pesos, flat venue fields, a computed `tier` (the first line), and the cancel window worked out
// on the server. Never `userId`, `holdId`, `paymentId` or `qrSecret`.
export const METHOD_LABELS = { gcash: 'GCash', maya: 'Maya', card: 'Card' } as const;

// Only the owner's own record carries the code (findOwnedByRefWithSecret)
type WithSecret = BookingRecord & { qrSecret?: string };

// One tier line of the order: the price paid, frozen at confirmation. `lineTotal` is the unit price
// times the quantity, worked out from whole centavos.
export interface BookingLineView {
    tierId: string;
    name: string;
    type: 'ga' | 'vip';
    qty: number;
    unitPrice: number;
    lineTotal: number;
    inclusions: string[];
}

export interface BookingView {
    ref: string;
    status: BookingRecord['status'];
    event: {
        id: string;
        title: string;
        acts: string[];
        startsAt: Date;
        doorsAt: Date | null;
        doorsLabel: string;
        organiserName: string | null;
        venue: string;
        venueName: string | null;
        venueAddress: string | null;
        venueDetail: string | null;
        city: string;
    };
    tier: { id: string; name: string; vip: boolean; inclusions: string[] };
    items: BookingLineView[];
    qty: number;
    total: number;
    currency: string;
    payment: {
        method: string;
        ref: string;
        statementDescriptor: string | null;
        verifiedAt: Date;
    };
    name: string;
    email: string;
    createdAt: Date;
    confirmedAt: Date | null;
    cancelledAt: Date | null;
    refund: {
        status: string;
        amount: number;
        reason: string;
        updatedAt: Date;
        attempts: number;
    } | null;
    cancelUntil: string;
    cancellable: boolean;
    serverNow: string;
}

export interface BookingDetailView extends BookingView {
    // HHB1:<ref>.<qrSecret>: present only for the owner of a confirmed booking
    qrCode?: string;
}

export const toBookingLines = (booking: Pick<BookingRecord, 'items'>): BookingLineView[] =>
    booking.items.map((line) => ({
        tierId: line.tierId,
        name: line.name,
        type: line.type,
        qty: line.qty,
        unitPrice: centavosToPesos(line.unitPriceCentavos),
        lineTotal: centavosToPesos(line.unitPriceCentavos * line.qty),
        inclusions: [...line.inclusions],
    }));

// `cancelUntilAt` is the live cancel deadline the caller loaded (bookingsService.cancelDeadlines),
// the same moment the cancel enforces. Without it the deadline comes from the booking's frozen
// start (no live event to read), as in unit tests.
function baseView(booking: BookingRecord, now: Date, cancelUntilAt?: Date): BookingView {
    const { event } = booking;
    const { venue } = event;
    const first = booking.items[0];
    if (!first) throw new Error(`Booking ${booking.ref} has no lines`);
    const cancelUntilMs = (cancelUntilAt ?? cancelUntil({ startsAt: event.startsAt })).getTime();
    return {
        ref: booking.ref,
        status: booking.status,
        event: {
            id: String(event.id),
            title: event.title,
            acts: [...event.acts],
            startsAt: event.startsAt,
            doorsAt: event.doorsAt ?? null,
            doorsLabel: event.doorsLabel ?? 'Doors',
            organiserName: event.organiserName ?? null,
            venue: venue.label,
            venueName: venue.name ?? null,
            venueAddress: venue.address ?? null,
            venueDetail: venue.detail ?? null,
            city: venue.city,
        },
        tier: {
            id: first.tierId,
            name: first.name,
            vip: first.type === 'vip',
            inclusions: [...first.inclusions],
        },
        items: toBookingLines(booking),
        qty: booking.qty,
        total: centavosToPesos(booking.totalCentavos),
        currency: booking.currency,
        payment: {
            method: METHOD_LABELS[booking.payment.method],
            ref: booking.payment.ref,
            statementDescriptor: booking.payment.statementDescriptor ?? null,
            verifiedAt: booking.payment.verifiedAt,
        },
        name: booking.name,
        email: booking.email,
        createdAt: booking.createdAt,
        confirmedAt: booking.confirmedAt ?? null,
        cancelledAt: booking.cancelledAt ?? null,
        refund: booking.refund
            ? {
                  status: booking.refund.status,
                  amount: centavosToPesos(booking.refund.amountCentavos),
                  reason: booking.refund.reason,
                  updatedAt: booking.refund.updatedAt,
                  attempts: booking.refund.attempts,
              }
            : null,
        cancelUntil: new Date(cancelUntilMs).toISOString(),
        cancellable: booking.status === 'confirmed' && now.getTime() < cancelUntilMs,
        serverNow: now.toISOString(),
    };
}

// A row of "My bookings": never the QR code, even for the owner, and never the secret.
export const toBookingListItem = (
    booking: BookingRecord,
    now: Date = new Date(),
    cancelUntilAt?: Date,
): BookingView => baseView(booking, now, cancelUntilAt);

// One booking. `qrCode` only when the viewer owns it and it is confirmed.
export function toBookingDetail(
    booking: WithSecret,
    viewerId: unknown,
    now: Date = new Date(),
    cancelUntilAt?: Date,
): BookingDetailView {
    const view: BookingDetailView = baseView(booking, now, cancelUntilAt);
    const isOwner = String(booking.userId) === String(viewerId);
    if (isOwner && booking.status === 'confirmed' && booking.qrSecret) {
        view.qrCode = `HHB1:${booking.ref}.${booking.qrSecret}`;
    }
    return view;
}

// One booking for an administrator: the same purchase details, and never the QR code. The code is
// the owner's alone, whatever the viewer's role.
export const toAdminBookingDetail = (
    booking: BookingRecord,
    now: Date = new Date(),
    cancelUntilAt?: Date,
): BookingView => baseView(booking, now, cancelUntilAt);
