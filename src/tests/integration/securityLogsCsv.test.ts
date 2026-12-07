// EBS-69, acceptance 6: (1) one full customer and admin journey runs under `captureLogs`, which
// collects what the real Winston logger writes after its formatter, and no secret or personal value
// of the journey is in it; (2) the booking CSV neutralises a formula in any text cell, with the leading
// characters = + - @ TAB and CR. Per-feature log tests live in each module (…LogSafety.test.ts).
import mongoose from 'mongoose';
import { afterEach, describe, expect, it } from 'vitest';
import { captureLogs, expectNoSentinels } from '../logCapture.js';
import { seedPaidBooking } from '../fixtures/index.js';
import { app, csrfAgent, signedInClient } from '../../mods/auth/tests/auth.helpers.js';
import { settled, tokenFromMail } from '../../mods/auth/tests/passwordReset.helpers.js';
import { paidOrder } from '../../mods/bookings/tests/cancel.helpers.js';
import { createSmtpTransport, setMailTransport } from '../../mods/email/index.js';
import { catcherConfig } from '../../mods/email/tests/fixtures.js';
import { startMailCatcher, type MailCatcher } from '../../mods/email/tests/mailCatcher.js';
import { enquiryBody, insertSkyboxEvent } from '../../mods/enquiries/tests/enquiries.helpers.js';
import { insertHoldEvent, single } from '../../mods/holds/tests/holdRoutes.helpers.js';
import {
    paymentOfBody,
    readPayment,
    startPay,
    usePaymentKit,
    waitForMail,
} from '../../mods/payments/tests/payments.helpers.js';

usePaymentKit();

const running: MailCatcher[] = [];
afterEach(async () => {
    await Promise.all(running.splice(0).map((c) => c.stop()));
});

const V1 = '/api/v1';
const S = {
    password: 'SENTINEL_Password_Zq9!',
    newPassword: 'SENTINEL_NewPassword_Wk4!',
    email: 'sentinel.person@example.com',
    mobileLocal: '0917 555 0199',
    mobileDigits: '09175550199',
    mobileStored: '+639175550199',
    enquiryMobile: '0917 555 0188',
    enquiryNotes: 'SENTINEL_ENQUIRY_NOTES_81',
    card: 'tok_test_ok_SENTINELCARD77',
    reply: 'SENTINEL_REPLY_TEXT_55',
    city: 'SENTINELCITY',
};

describe('a full journey leaves no secret or personal value in the log', () => {
    it('register, sign in, profile, forgot and reset, hold, card payment, enquiry, reply, bookings and exports', async () => {
        const logs = captureLogs();
        try {
            const catcher = await startMailCatcher();
            running.push(catcher);
            setMailTransport(createSmtpTransport(catcherConfig(catcher.port)));
            const seen: string[] = [];

            // Register and sign in (password, e-mail, cookie, CSRF token)
            const browser = await csrfAgent(app);
            seen.push(browser.token as string);
            await browser
                .post(`${V1}/auth/register`)
                .send({ firstName: 'Sen', lastName: 'Tinel', email: S.email, password: S.password })
                .expect(201);
            await browser.csrf();
            await browser.post(`${V1}/auth/sign-out`).send({}).expect(200);
            await browser.csrf();
            await browser
                .post(`${V1}/auth/sign-in`)
                .send({ email: S.email, password: S.password })
                .expect(200);
            seen.push(browser.cookie as string, browser.sid as string);
            await browser.csrf();
            seen.push(browser.token as string);
            // A wrong password and a bad body also write log lines
            await (
                await csrfAgent(app)
            )
                .post(`${V1}/auth/sign-in`)
                .send({ email: S.email, password: 'SENTINEL_Wrong_Password_1' })
                .expect(401);
            await browser
                .post(`${V1}/auth/lookup`)
                .send({ email: 'SENTINEL_NOT_AN_EMAIL' })
                .expect(422);

            // Profile (mobile, city)
            await browser
                .patch(`${V1}/account/profile`)
                .send({ firstName: 'Sen', lastName: 'Tinel', mobile: S.mobileLocal, city: S.city })
                .expect(200);

            // A hold, a card payment with a card token, the booking
            const event = await insertHoldEvent();
            const hold = (
                (
                    await browser
                        .post(`${V1}/holds`)
                        .send(single(event, 'ga', 2))
                        .expect(201)
                ).body as {
                    hold: { id: string };
                }
            ).hold;
            const paying = paymentOfBody(
                await startPay(browser, hold.id, { method: 'card', token: S.card }).expect(201),
            );
            const paid = paymentOfBody(await readPayment(browser, paying.id).expect(200));
            await waitForMail();
            const ref = paid.bookingRef as string;
            await browser.get(`${V1}/bookings/${ref}`).expect(200);
            await browser.get(`${V1}/bookings`).expect(200);
            const secret = (await mongoose.connection.collection('bookings').findOne({ ref }))
                ?.qrSecret as string;

            // An enquiry, an admin reply, the admin reads and the CSV
            const skybox = await insertSkyboxEvent();
            await browser
                .post(`${V1}/enquiries`)
                .send(enquiryBody(skybox, { mobile: S.enquiryMobile, notes: S.enquiryNotes }))
                .expect(201);
            const admin = (await signedInClient({ admin: true, email: 'admin@example.com' }))
                .client;
            const list = (await admin.get(`${V1}/admin/enquiries`).expect(200)).body as {
                items: { ref: string }[];
            };
            await admin
                .post(`${V1}/admin/enquiries/${list.items[0]?.ref}/replies`)
                .send({ message: S.reply })
                .expect(201);
            await admin.get(`${V1}/admin/bookings`).expect(200);
            await admin.get(`${V1}/admin/bookings/${ref}`).expect(200);
            await admin.get(`${V1}/admin/bookings/export`).expect(200);

            // Forgot and reset (the reset token, the new password)
            const other = await csrfAgent(app);
            await other.post(`${V1}/auth/forgot-password`).send({ email: S.email }).expect(200);
            await settled();
            const mail = catcher.messages.find((m) => /reset-password#token=/.test(m.text));
            const token = tokenFromMail(mail?.text ?? '');
            await other
                .post(`${V1}/auth/reset-password`)
                .send({ token, password: S.newPassword })
                .expect(200);

            // Cancel the booking (refund) and let the provider answer
            await browser.get(`${V1}/auth/me`).expect(401); // the reset ended this session
            expect(secret).toMatch(/^[0-9A-Z]{6}$/);

            const sentinels = [
                S.password,
                S.newPassword,
                S.email,
                S.mobileLocal,
                S.mobileDigits,
                S.mobileStored,
                S.enquiryMobile,
                S.enquiryNotes,
                S.card,
                S.reply,
                S.city,
                'SENTINEL_Wrong_Password_1',
                token,
                secret,
                `HHB1:${ref}.${secret}`,
                ...seen,
            ].filter(Boolean);
            // Control: the log is not empty, and it does hold the request lines of the journey
            expect(logs.lines().length).toBeGreaterThan(10);
            expect(logs.text()).toContain('/api/v1/auth/sign-in');
            expectNoSentinels(logs.text(), sentinels);
        } finally {
            logs.restore();
            setMailTransport(null);
        }
    });

    it('logs no buyer e-mail or name when a booking is paid and cancelled through the API', async () => {
        const logs = captureLogs();
        try {
            const order = await paidOrder();
            await order.buyer.client
                .post(`${V1}/bookings/${order.ref}/cancel`)
                .send({})
                .expect(200);
            const doc = await mongoose.connection
                .collection('users')
                .findOne({ _id: new mongoose.Types.ObjectId(order.buyer.userId) });
            expectNoSentinels(logs.text(), [String(doc?.email), 'Ana Reyes']);
        } finally {
            logs.restore();
        }
    });
});

describe('the booking CSV', () => {
    // The leading characters of a spreadsheet formula, and the two a spreadsheet also reads
    const TRIGGERS = ['=', '+', '-', '@', '\t', '\r'];
    const raw = (prefix: string, text: string): string => `${prefix}${text}`;

    it('escapes a formula in the buyer name, e-mail, event title and tier name, for each leading character', async () => {
        const admin = (await signedInClient({ admin: true, email: 'admin@example.com' })).client;
        const bookings = mongoose.connection.collection('bookings');
        const refs: string[] = [];
        for (const trigger of TRIGGERS) {
            const { booking } = await seedPaidBooking();
            await bookings.updateOne(
                { ref: booking.ref },
                {
                    $set: {
                        name: raw(trigger, 'cmd|calc'),
                        email: raw(trigger, 'x@example.com'),
                        'event.title': raw(trigger, 'SUM(A1:A9)'),
                        'items.0.name': raw(trigger, 'HYPERLINK("http://evil.example")'),
                    },
                },
            );
            refs.push(booking.ref);
        }

        const res = await admin.get(`${V1}/admin/bookings/export`).expect(200);
        const rows = parseCsv(res.text).slice(1);

        expect(rows).toHaveLength(TRIGGERS.length);
        for (const row of rows) {
            expect(row).toHaveLength(12);
            for (const cell of row) {
                expect(/^[=+\-@\t\r]/.test(cell), JSON.stringify(cell)).toBe(false);
            }
        }
        const names = rows.map((r) => r[1]);
        for (const trigger of TRIGGERS) expect(names).toContain(`'${trigger}cmd|calc`);
        expect(refs).toHaveLength(6);
    });

    it('leaves ordinary text, numbers and dates as they are', async () => {
        const admin = (await signedInClient({ admin: true, email: 'admin@example.com' })).client;
        await seedPaidBooking({ qty: 2 });

        const rows = parseCsv((await admin.get(`${V1}/admin/bookings/export`).expect(200)).text);

        expect(rows[1]?.[1]).toBe('Ana Reyes');
        expect(rows[1]?.[6]).toBe('2');
        expect(rows[1]?.[7]).toBe('1500');
    });
});

// A small RFC 4180 reader: quoted cells, doubled quotes, line breaks inside quotes
function parseCsv(text: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = '';
    let quoted = false;
    const body = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < body.length; i += 1) {
        const ch = body[i] as string;
        if (quoted) {
            if (ch === '"' && body[i + 1] === '"') {
                cell += '"';
                i += 1;
            } else if (ch === '"') quoted = false;
            else cell += ch;
        } else if (ch === '"') quoted = true;
        else if (ch === ',') {
            row.push(cell);
            cell = '';
        } else if (ch === '\n') {
            row.push(cell);
            rows.push(row);
            row = [];
            cell = '';
        } else if (ch === '\r' && body[i + 1] === '\n') {
            // CRLF ends the row; the \n is read next
        } else cell += ch;
    }
    if (cell !== '' || row.length) {
        row.push(cell);
        rows.push(row);
    }
    return rows;
}
