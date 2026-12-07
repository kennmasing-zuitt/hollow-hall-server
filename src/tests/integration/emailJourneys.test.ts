// EBS-69, acceptance 1 and 9: the three MVP emails (password reset, booking confirmation, enquiry
// reply) through a real SMTP server on 127.0.0.1 (the mail catcher; no real address). "Sent" means
// the SMTP server accepted the message; a refusal gives `failed` and never undoes a booking or loses a
// reply; the ticket QR text and its secret reach the owner's detail and nothing else.
import mongoose from 'mongoose';
import { afterEach, describe, expect, it } from 'vitest';
import { captureLogs, expectNoSentinels } from '../logCapture.js';
import { insertEnquiry } from '../fixtures/index.js';
import {
    app,
    csrfAgent,
    registerTestUser,
    signedInClient,
    testUser,
} from '../../mods/auth/tests/auth.helpers.js';
import { settled } from '../../mods/auth/tests/passwordReset.helpers.js';
import { paidOrder } from '../../mods/bookings/tests/cancel.helpers.js';
import { createSmtpTransport, setMailTransport } from '../../mods/email/index.js';
import { catcherConfig } from '../../mods/email/tests/fixtures.js';
import {
    startMailCatcher,
    type CatcherOptions,
    type MailCatcher,
} from '../../mods/email/tests/mailCatcher.js';
import { insertSkyboxEvent } from '../../mods/enquiries/tests/enquiries.helpers.js';
import {
    createdHold,
    holdBuyer,
    insertHoldEvent,
    single,
} from '../../mods/holds/tests/holdRoutes.helpers.js';
import {
    CARD,
    readPayment,
    startPay,
    paymentOfBody,
    usePaymentKit,
    waitForMail,
} from '../../mods/payments/tests/payments.helpers.js';

usePaymentKit();

const running: MailCatcher[] = [];
afterEach(async () => {
    await Promise.all(running.splice(0).map((c) => c.stop()));
});

// The kit's in-memory mailbox is replaced by a real SMTP conversation with the catcher
async function useSmtp(options: CatcherOptions = {}): Promise<MailCatcher> {
    const catcher = await startMailCatcher(options);
    running.push(catcher);
    setMailTransport(createSmtpTransport(catcherConfig(catcher.port)));
    return catcher;
}

const stored = (ref: string) => mongoose.connection.collection('bookings').findOne({ ref });

// A buyer's enquiry, saved, and an admin who answers it
async function enquiryToAnswer(email = 'priya@example.com') {
    const event = await insertSkyboxEvent({ title: 'Skybox Night' });
    const { user } = await registerTestUser({ email, firstName: 'Priya', lastName: 'Santos' });
    const doc = await insertEnquiry({
        eventId: event._id,
        userId: new mongoose.Types.ObjectId(user.id),
        name: 'Priya Santos',
        email,
    });
    const admin = (await signedInClient({ admin: true, email: 'admin@example.com' })).client;
    return { doc, admin, url: `/api/v1/admin/enquiries/${doc.ref}/replies` };
}

describe('the three MVP emails reach the SMTP server', () => {
    it('catches the reset mail, the booking confirmation and the enquiry reply, from the one sender', async () => {
        const catcher = await useSmtp();
        const { user } = await registerTestUser({ email: 'reset.me@example.com' });
        const browser = await csrfAgent(app);
        await browser.post('/api/v1/auth/forgot-password').send({ email: user.email }).expect(200);
        await settled();
        const order = await paidOrder();
        const { admin, url } = await enquiryToAnswer();
        await admin.post(url).send({ message: 'We can hold a box for you.' }).expect(201);

        expect(catcher.messages).toHaveLength(3);
        expect(catcher.messages.map((m) => m.from)).toEqual(
            Array(3).fill('no-reply@mail.hollowhall.masings.com'),
        );
        const reset = catcher.messages.find((m) => m.to.includes('reset.me@example.com'));
        expect(reset?.text).toMatch(/\/reset-password#token=/);
        const booking = catcher.messages.find((m) => m.text.includes(order.ref));
        expect(booking?.to).toEqual([expect.stringMatching(/@example\.com$/)]);
        const reply = catcher.messages.find((m) => m.to.includes('priya@example.com'));
        expect(reply?.text).toContain('We can hold a box for you.');
        expect(new Set(catcher.messages.map((m) => m.subject)).size).toBe(3);
    });

    it('marks the confirmation sent, with sentAt, only after the server accepted it', async () => {
        const catcher = await useSmtp({ acceptDelayMs: 400 });
        const event = await insertHoldEvent();
        const buyer = await holdBuyer();
        const hold = await createdHold(buyer.client, single(event, 'ga', 2));
        const started = Date.now();
        const payment = paymentOfBody(await startPay(buyer.client, hold.id, CARD).expect(201));
        const paid = paymentOfBody(await readPayment(buyer.client, payment.id).expect(200));
        const ref = paid.bookingRef as string;

        // The buyer already has the booking; the server has not accepted the mail yet
        expect((await stored(ref))?.status).toBe('confirmed');
        expect((await stored(ref))?.confirmationEmail).toMatchObject({
            status: 'queued',
            sentAt: null,
        });
        expect(catcher.messages).toHaveLength(0);

        await waitForMail();

        const after = (await stored(ref))?.confirmationEmail as {
            status: string;
            sentAt: Date;
            toEmail: string;
        };
        expect(after.status).toBe('sent');
        expect(catcher.messages).toHaveLength(1);
        expect(after.sentAt.getTime() - started).toBeGreaterThanOrEqual(350);
    });
});

describe('a refusing mail server (550) does not undo anything', () => {
    it('keeps the booking confirmed and marks the confirmation failed, with no sentAt and no provider text', async () => {
        await useSmtp({ rejectRecipientWith: 'SENTINEL-550 no such mailbox' });
        const buyer = await holdBuyer();
        const event = await insertHoldEvent();
        const hold = await createdHold(buyer.client, single(event, 'ga', 2));
        const paying = await startPay(buyer.client, hold.id, CARD).expect(201);
        const payment = paymentOfBody(paying);
        const paid = paymentOfBody(await readPayment(buyer.client, payment.id).expect(200));
        await waitForMail();

        const doc = await stored(paid.bookingRef as string);
        expect(paid.status).toBe('succeeded');
        expect(doc?.status).toBe('confirmed');
        expect(doc?.confirmationEmail).toMatchObject({ status: 'failed', sentAt: null });
        const mine = await buyer.client
            .get(`/api/v1/bookings/${String(paid.bookingRef)}`)
            .expect(200);
        expect(mine.text).not.toContain('SENTINEL');
        expect(JSON.stringify(paying.body)).not.toContain('SENTINEL');
        const hold2 = await mongoose.connection.collection('holds').findOne({
            _id: new mongoose.Types.ObjectId(hold.id),
        });
        expect(hold2?.status).toBe('paid');
    });

    it('saves the enquiry reply as failed, answers 502 without provider text, and keeps the enquiry new', async () => {
        await useSmtp({ rejectRecipientWith: 'SENTINEL-550 no such mailbox' });
        const { doc, admin, url } = await enquiryToAnswer();

        const res = await admin.post(url).send({ message: 'Please call us.' }).expect(502);

        expect(JSON.stringify(res.body)).not.toContain('SENTINEL');
        const saved = await mongoose.connection.collection('enquiries').findOne({ ref: doc.ref });
        expect(saved?.status).toBe('new');
        expect(saved?.replies).toHaveLength(1);
        expect(saved?.replies[0]).toMatchObject({
            message: 'Please call us.',
            deliveryStatus: 'failed',
            sentAt: null,
        });
        const detail = await admin.get(`/api/v1/admin/enquiries/${doc.ref}`).expect(200);
        expect(JSON.stringify(detail.body)).toContain('failed');
    });

    it('answers forgot-password 200 as usual when the server refuses (no account information)', async () => {
        await useSmtp({ rejectRecipientWith: 'SENTINEL-550 no such mailbox' });
        await registerTestUser();
        const browser = await csrfAgent(app);

        const known = await browser
            .post('/api/v1/auth/forgot-password')
            .send({ email: testUser.email });
        await settled();

        expect(known.status).toBe(200);
        expect(known.body).toEqual({ message: "We've sent a reset link." });
    });
});

describe('the ticket QR is for the owner only', () => {
    it('is in no mail, list, admin read, CSV or log, and only in the owner detail', async () => {
        const logs = captureLogs();
        try {
            const catcher = await useSmtp();
            const order = await paidOrder([
                { tierId: 'ga', qty: 2 },
                { tierId: 'vip', qty: 1 },
            ]);
            const secret = (await stored(order.ref))?.qrSecret as string;
            expect(secret).toMatch(/^[0-9A-Z]{6}$/);
            const qr = `HHB1:${order.ref}.${secret}`;
            const admin = (await signedInClient({ admin: true, email: 'admin@example.com' }))
                .client;
            const other = await holdBuyer();

            const owner = await order.buyer.client.get(`/api/v1/bookings/${order.ref}`).expect(200);
            const readers = [
                await order.buyer.client.get('/api/v1/bookings').expect(200),
                await admin.get('/api/v1/admin/bookings').expect(200),
                await admin.get(`/api/v1/admin/bookings/${order.ref}`).expect(200),
                await admin.get('/api/v1/admin/bookings/export').expect(200),
                await other.client.get(`/api/v1/bookings/${order.ref}`).expect(404),
            ];

            expect((owner.body as { booking: { qrCode?: string } }).booking.qrCode).toBe(qr);
            for (const res of readers) {
                expect(res.text).not.toContain(secret);
                expect(res.text).not.toContain('HHB1:');
            }
            expect(catcher.messages.length).toBeGreaterThan(0);
            for (const mail of catcher.messages) {
                expect(mail.text + mail.subject).not.toContain(secret);
                expect(mail.text + mail.subject).not.toContain('HHB1:');
            }
            expectNoSentinels(logs.text(), [secret, 'HHB1:']);
        } finally {
            logs.restore();
        }
    });
});
