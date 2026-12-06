import { eventsService } from '../../events/service/index.js';
import type { EventSummary } from '../../events/db/event.types.js';
import type { EnquiryRecord } from '../db/enquiry.types.js';

// An enquiry with the event it asks about (null when that event no longer exists)
export interface EnquiryWithEvent {
    enquiry: EnquiryRecord;
    event: EventSummary | null;
}

// Joins the events of a page of enquiries with one read for the whole page.
export const withEvents = async (enquiries: EnquiryRecord[]): Promise<EnquiryWithEvent[]> => {
    const ids = [...new Set(enquiries.map((e) => String(e.eventId)))];
    const events = new Map(
        (await eventsService.eventSummaries(ids)).map((event) => [String(event._id), event]),
    );
    return enquiries.map((enquiry) => ({
        enquiry,
        event: events.get(String(enquiry.eventId)) ?? null,
    }));
};
