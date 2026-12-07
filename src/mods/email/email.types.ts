export interface Venue {
    label: string;
    name: string;
    address: string;
    detail: string;
    city: string;
}

export interface EnquiryReplyData {
    firstName: string;
    enquiryRef: string; // HHE-...
    subject: string; // the subject of the customer's enquiry
    replyText: string;
}

// Snapshot data only. The ticket QR (`HHB1:<ref>.<qrSecret>`) is never part of an email.
export interface BookingConfirmationData {
    firstName: string;
    bookingRef: string; // HHB-...
    eventTitle: string;
    startsAt: Date;
    venue: Venue;
    lines: { tierName: string; quantity: number; unitPriceCentavos: number }[];
    totalCentavos: number;
    // Link to the booking page (`${CLIENT_URL}/bookings/<ref>`): it shows the ticket after sign-in
    ticketUrl: string;
}

export interface PasswordResetData {
    firstName: string;
    resetUrl: string; // built by the password-reset feature (EBS-73)
    expiresInMinutes: number;
}

// The only three notices the product sends. No free-form subject or body exists.
export type EmailRequest =
    | { template: 'enquiryReply'; to: string; data: EnquiryReplyData }
    | { template: 'bookingConfirmation'; to: string; data: BookingConfirmationData }
    | { template: 'passwordReset'; to: string; data: PasswordResetData };

export type EmailTemplate = EmailRequest['template'];

export interface RenderedEmail {
    subject: string;
    text: string;
}

export interface MailMessage extends RenderedEmail {
    from: string;
    to: string;
}

export interface MailTransport {
    // Resolves only when the server accepted the message. Rejects on any other outcome.
    send(message: MailMessage): Promise<{ messageId: string }>;
}

// `sent`: the SMTP server accepted the message (this says nothing about delivery to the inbox).
// `rejected`: the server refused it for good (5xx). `unavailable`: no answer, timeout, login or
// temporary failure; retrying later may work. Provider text is never returned.
export type SendResult =
    | { status: 'sent'; messageId: string }
    | { status: 'failed'; reason: 'rejected' | 'unavailable' };
