import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../core/loaders/app.js';
import { withTransaction } from '../../../core/db/withTransaction.js';
import { newId, seedPaidBooking } from '../../../tests/fixtures/index.js';
import type { AppModule } from '../../../shared/shared.types.js';
import { csrfAgent, signInAs, signedInClient } from '../../auth/tests/auth.helpers.js';
import { modsWithTestAuth } from '../../auth/tests/testAuth.module.js';
import { gaLine, insertEventWithHeld } from '../../holds/tests/holds.helpers.js';
import {
    bookingDocs,
    checkout,
    paymentOfBody,
    readPayment,
    startedPayment,
    usePaymentKit,
    waitForMail,
} from '../../payments/tests/payments.helpers.js';
import { createBookingsRouter } from '../rest/v1/bookings.routes.js';
import { BOOKINGS_BASE } from '../rest/v1/paths.js';
import { bookingsService } from '../service/index.js';
import { payment } from './bookings.helpers.js';
import {
    BOOKINGS_URLS,
    DAY,
    HOUR,
    MIXED,
    adminClient,
    allKeys,
    bookFor,
    bookingStored,
    customer,
    snapshot,
    type BookingBody,
    type MyPageBody,
} from './bookingReads.helpers.js';

usePaymentKit();
const bodyOf = (res: { body: unknown }): BookingBody =>
    (res.body as { booking: BookingBody }).booking;
const QR = /^HHB1:HHB-\d{6}-\d{4,}\.[2-9A-HJKMNP-TV-Z]{6}$/;

describe('GET /bookings/:id', () => {
    it('gives the owner of a confirmed booking the QR text HHB1:<ref>.<secret> of the stored secret', async () => {
        const a = await customer('a@example.com');
        const booking = await bookFor(a);
        const secret = (await bookingStored(booking.ref))?.qrSecret as string;

        const res = await a.client.get(BOOKINGS_URLS.byId(booking.ref)).expect(200);

        expect(Object.keys(res.body)).toEqual(['booking']);
        expect(bodyOf(res).qrCode).toBe(`HHB1:${booking.ref}.${secret}`);
        expect(bodyOf(res).qrCode).toMatch(QR);
        expect(allKeys(res.body).has('qrSecret')).toBe(false);
        expect(res.headers['cache-control']).toBe('no-store');
    });

    it('has no QR code for the owner of a pending, failed or cancelled booking, but it is addressable', async () => {
        const a = await customer('a@example.com');
        for (const status of ['pending', 'failed', 'cancelled'] as const) {
            const booking = await bookFor(a, { status });

            const res = await a.client.get(BOOKINGS_URLS.byId(booking.ref)).expect(200);

            expect(bodyOf(res).status).toBe(status);
            expect(bodyOf(res), status).not.toHaveProperty('qrCode');
            expect(JSON.stringify(res.body)).not.toContain('HHB1:');
        }
    });

    it('is 404 "Booking not found." for another customer’s booking, and the same for an unknown or malformed reference', async () => {
        const a = await customer('a@example.com');
        const b = await customer('b@example.com');
        const booking = await bookFor(a);

        const foreign = await b.client.get(BOOKINGS_URLS.byId(booking.ref));
        const unknown = await b.client.get(BOOKINGS_URLS.byId('HHB-000000-0000'));
        const malformed = await b.client.get(BOOKINGS_URLS.byId('not-a-ref'));

        for (const res of [foreign, unknown, malformed]) {
            expect(res.status).toBe(404);
            expect(res.body).toEqual({ message: 'Booking not found.' });
        }
        expect(JSON.stringify(foreign.body)).not.toContain('HHB1:');
    });

    it('is 404 for an administrator who does not own the booking: the QR code is the owner’s alone', async () => {
        const a = await customer('a@example.com');
        const booking = await bookFor(a);
        const admin = await adminClient();

        const res = await admin.get(BOOKINGS_URLS.byId(booking.ref));

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ message: 'Booking not found.' });
    });

    it('is 401 without a session', async () => {
        const a = await customer('a@example.com');
        const booking = await bookFor(a);
        const anon = await csrfAgent();

        const res = await anon.get(BOOKINGS_URLS.byId(booking.ref));

        expect(res.status).toBe(401);
        expect(res.body).toEqual({ message: 'Sign in required.' });
    });

    it('shows every tier line with its type and line total, and the frozen purchase details', async () => {
        const a = await customer('a@example.com');
        const booking = await bookFor(a, MIXED);

        const body = bodyOf(await a.client.get(BOOKINGS_URLS.byId(booking.ref)).expect(200));

        expect(body.items.map((l) => [l.tierId, l.type, l.qty, l.unitPrice, l.lineTotal])).toEqual([
            ['ga', 'ga', 2, 1500, 3000],
            ['vip', 'vip', 1, 4500, 4500],
        ]);
        expect(body).toMatchObject({ qty: 3, total: 7500, refund: null });
        expect(body.payment).toMatchObject({ method: 'GCash', ref: booking.payment.ref });
        expect(body.name).toBe(booking.name);
        expect(body.event.title).toBe(booking.event.title);
    });

    it('works serverNow, cancelUntil and cancellable out on the server (24 hours before the start)', async () => {
        const a = await customer('a@example.com');
        const startsAt = new Date(Date.now() + 5 * DAY);
        const open = await bookFor(a, { event: snapshot(newId(), 'Far', startsAt) });
        const soon = await bookFor(a, {
            event: snapshot(newId(), 'Soon', new Date(Date.now() + 10 * HOUR)),
        });
        const before = Date.now();

        const far = bodyOf(await a.client.get(BOOKINGS_URLS.byId(open.ref)).expect(200));
        const near = bodyOf(await a.client.get(BOOKINGS_URLS.byId(soon.ref)).expect(200));

        expect(far.cancelUntil).toBe(new Date(startsAt.getTime() - DAY).toISOString());
        expect(far.cancellable).toBe(true);
        expect(near.cancellable).toBe(false);
        expect(Date.parse(far.serverNow)).toBeGreaterThanOrEqual(before - 5);
        expect(Date.parse(far.serverNow)).toBeLessThanOrEqual(Date.now());
    });

    it('is 429 after the limit, counting every answer: found, not found and malformed', async () => {
        const limited: AppModule = {
            name: 'bookings',
            basePath: BOOKINGS_BASE,
            routers: { v1: createBookingsRouter({ lookupLimit: 3 }) },
        };
        const app = createApp({
            mods: [...modsWithTestAuth.filter((m) => m.name !== 'bookings'), limited],
        });
        const { client, userId } = await signedInClient({ email: 'a@example.com', app });
        const booking = await bookFor({ id: new mongoose.Types.ObjectId(userId) });
        const ask = (ref: string) => client.get(BOOKINGS_URLS.byId(ref));

        const statuses = [
            (await ask(booking.ref)).status,
            (await ask('HHB-000000-0000')).status,
            (await ask('not-a-ref')).status,
            (await ask(booking.ref)).status,
        ];

        expect(statuses).toEqual([200, 404, 404, 429]);
    });
});

describe('statechart rules, read through the booking routes', () => {
    it('rule 3 PaidMeansConfirmedOnce: a paid hold reads as one confirmed booking, with the code once', async () => {
        const co = await checkout(2);
        const paying = await startedPayment(co);
        const paid = paymentOfBody(await readPayment(co.buyer.client, paying.id).expect(200));
        await waitForMail();
        const ref = paid.bookingRef as string;

        const detail = bodyOf(await co.buyer.client.get(BOOKINGS_URLS.byId(ref)).expect(200));
        const list = (await co.buyer.client.get(BOOKINGS_URLS.list).expect(200)).body as MyPageBody;

        expect(paid.status).toBe('succeeded');
        expect(await bookingDocs()).toHaveLength(1);
        expect(detail.status).toBe('confirmed');
        expect(detail.qrCode).toMatch(QR);
        expect(list.bookings.map((b) => b.ref)).toEqual([ref]);
        expect(list.total).toBe(1);
        expect(JSON.stringify(list)).not.toContain('HHB1:');
    });

    it('rule 4 MoneyIsAccounted: a late payment reads as a failed booking with its refund and no code, outside the history', async () => {
        const a = await customer('a@example.com');
        const { hold } = await insertEventWithHeld([gaLine(2)], { userId: a.id });
        const booking = await withTransaction((session) =>
            bookingsService.recordLatePayment(
                {
                    holdId: hold._id,
                    paymentId: newId(),
                    payment: payment(),
                    amountCentavos: 300_000,
                },
                session,
            ),
        );

        const detail = bodyOf(await a.client.get(BOOKINGS_URLS.byId(booking.ref)).expect(200));
        const list = (await a.client.get(BOOKINGS_URLS.list).expect(200)).body as MyPageBody;

        expect(detail.status).toBe('failed');
        expect(detail).not.toHaveProperty('qrCode');
        expect(detail.refund).toMatchObject({
            status: 'pending',
            amount: 3000,
            reason: 'late_payment',
        });
        expect(list.bookings).toEqual([]);
    });

    it('rule 5 RefundOnlyForTakenMoney: a refund shows on a booking whose payment succeeded, never above the total', async () => {
        const seeded = await seedPaidBooking({ qty: 2, cancelled: true });
        const plain = await seedPaidBooking({ qty: 1 });
        for (const { user, booking } of [seeded, plain]) {
            const client = await csrfAgent();
            await signInAs(client, String(user._id));
            const body = bodyOf(await client.get(BOOKINGS_URLS.byId(booking.ref)).expect(200));
            if (booking.status === 'cancelled') {
                const refund = body.refund as { amount: number; status: string };
                expect(refund.status).toBe('pending');
                expect(refund.amount).toBeGreaterThan(0);
                expect(refund.amount).toBeLessThanOrEqual(body.total);
                expect(body).not.toHaveProperty('qrCode');
            } else {
                expect(body.refund).toBeNull();
            }
        }
    });
});
