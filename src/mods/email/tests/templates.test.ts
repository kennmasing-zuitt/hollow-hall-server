import { describe, expect, it } from 'vitest';
import { renderEmail } from '../templates/index.js';
import { formatManila, formatPesos } from '../templates/format.js';
import { bookingData, bookingEmail, enquiryEmail, resetEmail } from './fixtures.js';

describe('email templates', () => {
    it('renders the enquiry reply with the reference and the reply text', () => {
        const { subject, text } = renderEmail(enquiryEmail());

        expect(subject).toBe('Re: Parking at the hall (HHE-2612060001)');
        expect(text).toContain('Hi Mara,');
        expect(text).toContain('HHE-2612060001');
        expect(text).toContain('Parking is free on Mabini Street after 6 pm.');
    });

    it('keeps a subject on one line', () => {
        const email = enquiryEmail();
        if (email.template !== 'enquiryReply') throw new Error('fixture');
        email.data.subject = 'Line one\r\nBcc: attacker@example.com';

        expect(renderEmail(email).subject).not.toMatch(/[\r\n]/);
    });

    it('renders the booking confirmation from the snapshot', () => {
        const { subject, text } = renderEmail(bookingEmail());

        expect(subject).toBe('Booking confirmed: Lantern Night (HHB-2612060001)');
        expect(text).toContain('Event: Lantern Night');
        expect(text).toContain('Hollow Hall Main Stage, 12 Mabini Street, Quezon City');
        expect(text).toContain('Note: Enter by the east gate');
        expect(text).toContain('2 x General at ₱1,500.50 each');
        expect(text).toContain('1 x VIP at ₱5,000.00 each');
        expect(text).toContain('Total paid: ₱8,001.00');
    });

    it('shows the start in Asia/Manila (an instant at 2026-12-31T16:30Z is Jan 1, 2027)', () => {
        const { text } = renderEmail(bookingEmail());

        expect(text).toMatch(/When: January 1, 2027 at 12:30 AM \(Asia\/Manila\)/);
    });

    it('never includes the ticket QR, even when the input carries the secret', () => {
        const data = {
            ...bookingData,
            qrSecret: 'QR-SENTINEL',
            qr: 'HHB1:HHB-2612060001.QR-SENTINEL',
        };

        const { subject, text } = renderEmail({
            template: 'bookingConfirmation',
            to: 'a@example.com',
            data,
        });

        expect(`${subject}\n${text}`).not.toContain('HHB1:');
        expect(`${subject}\n${text}`).not.toContain('QR-SENTINEL');
        expect(text).toContain('My Bookings');
    });

    it('links to the booking page for the ticket', () => {
        const { text } = renderEmail(bookingEmail());

        expect(text).toContain('Your ticket: https://hh.test/bookings/HHB-261206-0001');
    });

    it('renders the password reset with the given link and 30 minutes', () => {
        const { subject, text } = renderEmail(
            resetEmail('mara@example.com', 'https://hh.test/reset-password#token=T1'),
        );

        expect(subject).toBe('Reset your Hollow Hall password');
        expect(text).toContain('https://hh.test/reset-password#token=T1');
        expect(text).toContain('30 minutes');
    });

    it('refuses an unknown template', () => {
        const bad = { template: 'newsletter', to: 'a@example.com', data: {} };

        expect(() => renderEmail(bad as never)).toThrow('Unknown email template');
    });
});

describe('format helpers', () => {
    it.each([
        [0, '₱0.00'],
        [5, '₱0.05'],
        [150050, '₱1,500.50'],
        [123456789, '₱1,234,567.89'],
    ])('formats %i centavos as %s', (centavos, expected) => {
        expect(formatPesos(centavos)).toBe(expected);
    });

    it.each([1.5, -1, Number.NaN])('rejects %s centavos', (value) => {
        expect(() => formatPesos(value)).toThrow(RangeError);
    });

    it('rejects an invalid date', () => {
        expect(() => formatManila(new Date('nope'))).toThrow(RangeError);
    });
});
