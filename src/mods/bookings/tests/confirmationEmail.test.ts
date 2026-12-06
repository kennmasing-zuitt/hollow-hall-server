import mongoose from 'mongoose';
import { afterEach, describe, expect, it } from 'vitest';
import { withTransaction } from '../../../core/db/withTransaction.js';
import { atManila, useFakeClock, type FakeClock } from '../../../tests/fixtures/index.js';
import { insertEventWithHeld } from '../../holds/tests/holds.helpers.js';
import type { EmailStatus } from '../db/booking.types.js';
import { bookingsService } from '../service/index.js';
import { bookingDoc, convert } from './bookings.helpers.js';

let clock: FakeClock | undefined;
afterEach(() => {
    clock?.restore();
    clock = undefined;
});

const setStatus = (id: mongoose.Types.ObjectId, status: EmailStatus): Promise<boolean> =>
    withTransaction((session) => bookingsService.setConfirmationEmail(id, status, session));

async function freshBooking(): Promise<{ id: mongoose.Types.ObjectId; ref: string }> {
    const { hold } = await insertEventWithHeld();
    const booking = await convert(hold);
    return { id: booking._id, ref: booking.ref };
}

describe('confirmationEmail', () => {
    it('starts queued with no sentAt and the buyer address', async () => {
        const { ref } = await freshBooking();
        const stored = await bookingDoc(ref);
        expect(stored?.confirmationEmail).toEqual({
            status: 'queued',
            sentAt: null,
            toEmail: 'ana@example.com',
        });
    });

    it('queued -> sent sets sentAt', async () => {
        clock = useFakeClock(atManila('2026-12-06T10:00'));
        const { id, ref } = await freshBooking();
        clock.advance(2);

        expect(await setStatus(id, 'sent')).toBe(true);

        expect((await bookingDoc(ref))?.confirmationEmail).toMatchObject({
            status: 'sent',
            sentAt: clock.now(),
        });
    });

    it('queued -> failed keeps sentAt null', async () => {
        const { id, ref } = await freshBooking();

        expect(await setStatus(id, 'failed')).toBe(true);

        expect((await bookingDoc(ref))?.confirmationEmail).toMatchObject({
            status: 'failed',
            sentAt: null,
        });
    });

    it('failed -> queued is a retry, and sentAt stays null until it is sent', async () => {
        const { id, ref } = await freshBooking();
        await setStatus(id, 'failed');

        expect(await setStatus(id, 'queued')).toBe(true);
        expect((await bookingDoc(ref))?.confirmationEmail).toMatchObject({
            status: 'queued',
            sentAt: null,
        });
        expect(await setStatus(id, 'sent')).toBe(true);
        expect(
            ((await bookingDoc(ref))?.confirmationEmail as { sentAt: Date }).sentAt,
        ).toBeInstanceOf(Date);
    });

    it.each<[EmailStatus, EmailStatus]>([
        ['sent', 'queued'],
        ['sent', 'failed'],
        ['sent', 'sent'],
        ['queued', 'queued'],
    ])('refuses %s -> %s and changes nothing', async (from, to) => {
        const { id, ref } = await freshBooking();
        if (from === 'sent') await setStatus(id, 'sent');
        const before = (await bookingDoc(ref))?.confirmationEmail;

        expect(await setStatus(id, to)).toBe(false);

        expect((await bookingDoc(ref))?.confirmationEmail).toEqual(before);
    });

    it('lets one of two competing writers win', async () => {
        const { id } = await freshBooking();
        const results = await Promise.all([setStatus(id, 'sent'), setStatus(id, 'failed')]);
        expect(results.filter(Boolean)).toHaveLength(1);
    });
});
