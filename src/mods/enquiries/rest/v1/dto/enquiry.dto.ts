import type { EnquiryRecord } from '../../../db/enquiry.types.js';
import type { EnquiryWithEvent } from '../../../service/index.js';

// The enquiry as the client mocks show it (src/mocks/enquiries.js). Never sent: `_id`, `userId`,
// `adminUserId`. The buyer sees no replies here: the list is `[]` (replies are an organiser
// view, and only the reply route writes them, EBS-70).

export interface EnquiryView {
    ref: string;
    eventId: string;
    tierId: string;
    tierName: string;
    partySize: number;
    occasion: string;
    company: string;
    mobile: string;
    notes: string;
    newsOptIn: boolean;
    status: string;
    createdAt: string;
    name: string;
    email: string;
    replies: ReplyView[];
}

export interface ReplyView {
    message: string;
    sentAt: string | null;
    by: string;
    toEmail: string;
    deliveryStatus: string;
}

export interface AdminEnquiryView extends EnquiryView {
    event: { id: string; title: string; startsAt: string | null; venue: string };
}

const toReply = (reply: EnquiryRecord['replies'][number]): ReplyView => ({
    message: reply.message,
    sentAt: reply.sentAt?.toISOString() ?? null,
    by: reply.by,
    toEmail: reply.toEmail,
    deliveryStatus: reply.deliveryStatus,
});

function toView(enquiry: EnquiryRecord, replies: ReplyView[]): EnquiryView {
    return {
        ref: enquiry.ref,
        eventId: String(enquiry.eventId),
        tierId: enquiry.tierId,
        tierName: enquiry.tierName,
        partySize: enquiry.partySize,
        occasion: enquiry.occasion,
        company: enquiry.company ?? '',
        mobile: enquiry.mobile,
        notes: enquiry.notes ?? '',
        newsOptIn: enquiry.newsOptIn,
        status: enquiry.status,
        createdAt: enquiry.createdAt.toISOString(),
        name: enquiry.name,
        email: enquiry.email,
        replies,
    };
}

// What the buyer gets back after asking
export const toEnquiry = (enquiry: EnquiryRecord): EnquiryView => toView(enquiry, []);

// The organiser's view: the event joined in (blank when it no longer exists, as the mock does)
// and every reply. `venue` is the venue label.
export const toAdminEnquiry = ({ enquiry, event }: EnquiryWithEvent): AdminEnquiryView => ({
    ...toView(enquiry, enquiry.replies.map(toReply)),
    event: event
        ? {
              id: String(event._id),
              title: event.title,
              startsAt: event.startsAt?.toISOString() ?? null,
              venue: event.venue?.label ?? '',
          }
        : { id: String(enquiry.eventId), title: '', startsAt: null, venue: '' },
});
