import { withTransaction } from '../../../core/db/withTransaction.js';
import { env } from '../../../core/config/env.js';
import { logger } from '../../../core/logger.js';
import { safeError } from '../../../core/logging/safeError.js';
import type { BookingRecord } from '../../bookings/db/booking.types.js';
import { bookingsService } from '../../bookings/service/index.js';
import { sendEmail } from '../../email/index.js';

// The confirmation e-mail, sent after the booking transaction committed and only by the writer
// that won the settle. It carries the booking snapshot and a link to the booking page, never the
// ticket QR text or the private code. `sent` is recorded only when the SMTP server accepted the
// message; a refusal records `failed` and changes nothing else (the booking stays confirmed).
// A crash between the commit and this send leaves the e-mail `queued` (no automatic resend, to
// avoid duplicate mail). TODO(EBS-63): a resend job once Kenneth wants one.
export async function sendConfirmation(booking: BookingRecord): Promise<void> {
    const result = await sendEmail({
        template: 'bookingConfirmation',
        to: booking.email,
        data: {
            firstName: booking.name.split(' ')[0] ?? booking.name,
            bookingRef: booking.ref,
            eventTitle: booking.event.title,
            startsAt: booking.event.startsAt,
            venue: {
                label: booking.event.venue.label,
                name: booking.event.venue.name ?? '',
                address: booking.event.venue.address ?? '',
                detail: booking.event.venue.detail ?? '',
                city: booking.event.venue.city,
            },
            lines: booking.items.map((line) => ({
                tierName: line.name,
                quantity: line.qty,
                unitPriceCentavos: line.unitPriceCentavos,
            })),
            totalCentavos: booking.totalCentavos,
            ticketUrl: `${env.CLIENT_URL.replace(/\/$/, '')}/bookings/${booking.ref}`,
        },
    });
    const status = result.status === 'sent' ? 'sent' : 'failed';
    await withTransaction((session) =>
        bookingsService.setConfirmationEmail(booking._id, status, session),
    );
}

const running = new Set<Promise<void>>();

// Starts the send without making the caller wait for the SMTP server. It never throws; a failure
// is logged by name and code only.
export function trackConfirmation(booking: BookingRecord): void {
    const task: Promise<void> = sendConfirmation(booking)
        .catch((err: unknown) => {
            logger.error('Booking confirmation e-mail step failed', { error: safeError(err) });
        })
        .finally(() => {
            running.delete(task);
        });
    running.add(task);
}

// Waits for the sends in progress: shutdown (before MongoDB closes) and tests.
export async function waitForConfirmations(): Promise<void> {
    while (running.size > 0) await Promise.all([...running]);
}
