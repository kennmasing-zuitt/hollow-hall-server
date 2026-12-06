import mongoose from 'mongoose';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../core/loaders/app.js';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../../tests/logCapture.js';
import { newId } from '../../../tests/fixtures/index.js';
import { insertEventWithHeld, gaLine } from '../../holds/tests/holds.helpers.js';
import { bookingDoc } from './bookings.helpers.js';
import { TEST_BOOKINGS, modsWithTestBookings } from './testBookings.module.js';

const app = createApp({ mods: modsWithTestBookings });
const get = (url: string): request.Test => request(app).get(url).set('X-Forwarded-Proto', 'https');

const SENTINEL_NAME = 'SentinelBuyerEbs60';
const SENTINEL_EMAIL = 'sentinel-buyer-ebs60@example.com';
const SENTINEL_MOBILE = '+639SENTINEL60';
const SENTINEL_CRASH = 'SENTINEL_CRASH_TEXT_60';

// Release gate for bookings: the QR secret and the buyer's personal fields never reach the log,
// on the confirmation, owner read, other-viewer read and failure paths.
describe('booking log output', () => {
    let logs: LogCapture;
    beforeEach(() => {
        logs = captureLogs();
    });
    afterEach(() => {
        logs.restore();
    });

    it('logs no qrSecret, QR text, buyer name, e-mail or mobile on convert, read and failure paths', async () => {
        const { hold } = await insertEventWithHeld([gaLine(2)], {
            purchaser: { name: SENTINEL_NAME, email: SENTINEL_EMAIL, mobile: SENTINEL_MOBILE },
        });
        const paymentId = newId();

        const converted = await get(`${TEST_BOOKINGS}/convert/${hold._id}/${paymentId}`).expect(
            200,
        );
        const ref = converted.body.ref as string;
        const secret = (await bookingDoc(ref))?.qrSecret as string;
        expect(secret).toMatch(/^[2-9A-HJKMNP-TV-Z]{6}$/);

        // the owner gets the code, a stranger and a repeat conversion do not
        const owner = await get(`${TEST_BOOKINGS}/read/${ref}/${hold.userId}`).expect(200);
        expect(owner.body.qrCode).toBe(`HHB1:${ref}.${secret}`);
        const stranger = await get(`${TEST_BOOKINGS}/read/${ref}/${newId()}`).expect(200);
        expect(stranger.body).toEqual({ message: 'not found' });
        await get(`${TEST_BOOKINGS}/convert/${hold._id}/${newId()}`).expect(409);
        await get(`${TEST_BOOKINGS}/crash/${SENTINEL_CRASH}`).expect(500);

        const text = logs.text();
        expect(text.length).toBeGreaterThan(0);
        expectNoSentinels(text, [
            secret,
            `HHB1:${ref}.${secret}`,
            SENTINEL_NAME,
            SENTINEL_EMAIL,
            SENTINEL_MOBILE,
            SENTINEL_CRASH,
        ]);
        // the secret is not part of any response a stranger or a list gets either
        expect(JSON.stringify(stranger.body)).not.toContain(secret);
        expect(mongoose.connection.readyState).toBe(1);
    });
});
