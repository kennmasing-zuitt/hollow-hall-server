import type { EnquiryReplyData } from '../../email/index.js';
import type { EnquiryWithEvent } from './withEvents.js';

// The first word of a name, for the greeting when the buyer's account is gone
const firstWord = (name: string): string => name.trim().split(/\s+/)[0] ?? '';

// What the e-mail template needs. The subject is the one the buyer asked about: the event title
// and the tier name (the tier name alone when the event no longer exists).
export const buildReplyData = (
    { enquiry, event }: EnquiryWithEvent,
    buyerFirstName: string | undefined,
    replyText: string,
): EnquiryReplyData => ({
    firstName: buyerFirstName || firstWord(enquiry.name),
    enquiryRef: enquiry.ref,
    subject: event?.title ? `${event.title} — ${enquiry.tierName}` : enquiry.tierName,
    replyText,
});
