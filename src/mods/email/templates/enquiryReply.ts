import type { EnquiryReplyData, RenderedEmail } from '../email.types.js';
import { oneLine } from './format.js';

export function renderEnquiryReply(data: EnquiryReplyData): RenderedEmail {
    return {
        subject: oneLine(`Re: ${data.subject} (${data.enquiryRef})`),
        text: [
            `Hi ${data.firstName},`,
            '',
            `Thank you for contacting Hollow Hall. Here is our reply to your enquiry ${data.enquiryRef}:`,
            '',
            data.replyText,
            '',
            'Hollow Hall',
        ].join('\n'),
    };
}
