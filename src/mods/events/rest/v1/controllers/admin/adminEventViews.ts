import { bookingsService } from '../../../../../bookings/service/index.js';
import type { EventRecord } from '../../../../db/event.types.js';
import { toAdminEvent } from '../../dto/admin/adminEvent.dto.js';

type AdminEventView = ReturnType<typeof toAdminEvent>;

// The admin shape of some events, with the sales read from the confirmed bookings in one query.
// Done here, in the controller layer: bookings already calls the events service, so the events
// service and repository must not call bookings.
export async function toAdminEvents(events: EventRecord[], now: Date): Promise<AdminEventView[]> {
    const totals = await bookingsService.eventTotals(events.map((event) => event._id));
    // Refund totals matter only for cancelled events: one more grouped read, for those alone
    const cancelled = events.filter((event) => event.status === 'cancelled');
    const refunds = await bookingsService.eventRefundTotals(cancelled.map((event) => event._id));
    return events.map((event) =>
        toAdminEvent(event, now, totals.get(String(event._id)), refunds.get(String(event._id))),
    );
}

export async function toAdminEventView(event: EventRecord, now: Date): Promise<AdminEventView> {
    const [view] = await toAdminEvents([event], now);
    return view as AdminEventView;
}
