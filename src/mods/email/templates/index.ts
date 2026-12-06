import type { EmailRequest, RenderedEmail } from '../email.types.js';
import { renderBookingConfirmation } from './bookingConfirmation.js';
import { renderEnquiryReply } from './enquiryReply.js';
import { renderPasswordReset } from './passwordReset.js';

// Throws for a template that is not one of the three (a programmer error, never user input).
export function renderEmail(email: EmailRequest): RenderedEmail {
    switch (email.template) {
        case 'enquiryReply':
            return renderEnquiryReply(email.data);
        case 'bookingConfirmation':
            return renderBookingConfirmation(email.data);
        case 'passwordReset':
            return renderPasswordReset(email.data);
        default:
            throw new Error(
                `Unknown email template: ${String((email as { template: unknown }).template)}`,
            );
    }
}
