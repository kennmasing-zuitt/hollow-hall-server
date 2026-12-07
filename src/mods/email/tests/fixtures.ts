import type { BookingConfirmationData, EmailRequest, SmtpConfig } from '../index.js';

export const bookingData: BookingConfirmationData = {
    firstName: 'Mara',
    bookingRef: 'HHB-2612060001',
    eventTitle: 'Lantern Night',
    startsAt: new Date('2026-12-31T16:30:00Z'), // 2027-01-01 00:30 in Manila
    venue: {
        label: 'Hollow Hall',
        name: 'Hollow Hall Main Stage',
        address: '12 Mabini Street',
        detail: 'Enter by the east gate',
        city: 'Quezon City',
    },
    lines: [
        { tierName: 'General', quantity: 2, unitPriceCentavos: 150050 },
        { tierName: 'VIP', quantity: 1, unitPriceCentavos: 500000 },
    ],
    totalCentavos: 800100,
    ticketUrl: 'https://hh.test/bookings/HHB-261206-0001',
};

export const bookingEmail = (to = 'mara@example.com'): EmailRequest => ({
    template: 'bookingConfirmation',
    to,
    data: bookingData,
});

export const resetEmail = (
    to = 'mara@example.com',
    resetUrl = 'https://hh.test/reset-password#token=abc',
): EmailRequest => ({
    template: 'passwordReset',
    to,
    data: { firstName: 'Mara', resetUrl, expiresInMinutes: 30 },
});

export const enquiryEmail = (to = 'mara@example.com'): EmailRequest => ({
    template: 'enquiryReply',
    to,
    data: {
        firstName: 'Mara',
        enquiryRef: 'HHE-2612060001',
        subject: 'Parking at the hall',
        replyText: 'Parking is free on Mabini Street after 6 pm.',
    },
});

export const catcherConfig = (port: number, extra: Partial<SmtpConfig> = {}): SmtpConfig => ({
    host: '127.0.0.1',
    port,
    secure: false,
    user: '',
    pass: '',
    timeoutMs: 3000,
    ...extra,
});
