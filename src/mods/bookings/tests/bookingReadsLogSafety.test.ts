import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../../tests/logCapture.js';
import { buildBooking } from '../../../tests/fixtures/index.js';
import type { BookingRecord } from '../db/booking.types.js';
import { bookingsService } from '../service/index.js';
import {
    ADMIN_BOOKINGS_URLS,
    BOOKINGS_URLS,
    adminClient,
    bookFor,
    bookingStored,
    customer,
} from './bookingReads.helpers.js';

const NAME = 'SentinelBuyerNameEbs64';
const EMAIL = 'sentinel-buyer-ebs64@example.com';
const SECRET = 'ZQ7K9M'; // a valid six-character code, so the schema accepts it
const CRASH = 'SENTINEL_CRASH_TEXT_64';

// Release gate for the booking reads: the QR secret and QR text, the buyer's name and e-mail, the
// cookie and the CSRF token never reach the log, on a read, a list, an export, a refused request
// and a step that throws (before the first byte and half way through the file).
describe('booking reads log output', () => {
    let logs: LogCapture;
    beforeEach(() => {
        logs = captureLogs();
    });
    afterEach(() => {
        logs.restore();
        vi.restoreAllMocks();
    });

    it('logs no secret, QR text, buyer field, cookie or token on any read path', async () => {
        const admin = await adminClient();
        const owner = await customer('owner-ebs64@example.com');
        const stranger = await customer('stranger-ebs64@example.com');
        const booking = await bookFor(owner, { name: NAME, email: EMAIL, qrSecret: SECRET });
        const secretInDb = (await bookingStored(booking.ref))?.qrSecret;
        expect(secretInDb).toBe(SECRET);
        const cookies = [admin, owner.client].map((c) => c.cookie as string);
        const sentinels = [
            SECRET,
            `HHB1:${booking.ref}.${SECRET}`,
            NAME,
            EMAIL,
            CRASH,
            admin.token as string,
            owner.client.token as string,
            ...cookies,
            ...cookies.map((c) => c.split('=')[1] as string),
        ];

        // the owner gets the code; list, stranger, admin detail, admin list and export do not
        const detail = await owner.client.get(BOOKINGS_URLS.byId(booking.ref)).expect(200);
        expect(detail.body.booking.qrCode).toBe(`HHB1:${booking.ref}.${SECRET}`);
        await owner.client.get(BOOKINGS_URLS.list).expect(200);
        await stranger.client.get(BOOKINGS_URLS.byId(booking.ref)).expect(404);
        await admin.get(ADMIN_BOOKINGS_URLS.byId(booking.ref)).expect(200);
        await admin.get(`${ADMIN_BOOKINGS_URLS.list}?date=all`).expect(200);
        const csv = await admin.get(ADMIN_BOOKINGS_URLS.export).expect(200);
        await admin.get(`${ADMIN_BOOKINGS_URLS.list}?status=nope`).expect(422);
        await admin.get(`${ADMIN_BOOKINGS_URLS.export}?event=${EMAIL}`).expect(422);
        await owner.client.get(BOOKINGS_URLS.byId(`${EMAIL}`)).expect(404);

        // a step that throws before the answer: the 500 text has no detail
        vi.spyOn(bookingsService, 'getMine').mockRejectedValueOnce(
            new Error(`db down for ${EMAIL} ${SECRET} ${CRASH}`),
        );
        const broken = await owner.client.get(BOOKINGS_URLS.byId(booking.ref)).expect(500);
        expect(broken.body).toEqual({ message: 'Something went wrong.' });

        const text = logs.text();
        expect(text).toContain('Request finished');
        expectNoSentinels(text, sentinels);
        // the file has the buyer (it is an admin file) but never the secret or the code
        expect(csv.text).toContain(NAME);
        expect(csv.text).not.toContain(SECRET);
        expect(csv.text).not.toContain('HHB1:');
    });

    it('logs no secret or buyer field when the export fails before it starts or half way through', async () => {
        const admin = await adminClient();
        const sentinels = [SECRET, NAME, EMAIL, CRASH];

        vi.spyOn(bookingsService, 'exportAdmin').mockRejectedValueOnce(
            new Error(`export down ${EMAIL} ${CRASH}`),
        );
        const before = await admin.get(ADMIN_BOOKINGS_URLS.export).expect(500);
        expect(before.body).toEqual({ message: 'Something went wrong.' });

        // one good row, then the database goes away: the status line is sent, so the connection closes
        const row = buildBooking({ name: NAME, email: EMAIL, qrSecret: SECRET });
        const rows = {
            async *[Symbol.asyncIterator](): AsyncGenerator<BookingRecord> {
                yield row as unknown as BookingRecord;
                throw new Error(`cursor lost ${NAME} ${EMAIL} ${SECRET} ${CRASH}`);
            },
            close: vi.fn(async () => undefined),
        };
        vi.spyOn(bookingsService, 'exportAdmin').mockResolvedValueOnce({ rows, total: 1 });
        const half = await admin.get(ADMIN_BOOKINGS_URLS.export).then(
            (res) => ({ ok: true as const, text: res.text }),
            (err: unknown) => ({ ok: false as const, err }),
        );

        // the client never gets a complete, valid-looking file after the failure
        if (half.ok) expect(half.text.endsWith('\r\n') && half.text.includes(row.ref)).toBe(false);
        expect(rows.close).toHaveBeenCalledTimes(1);
        const text = logs.text();
        expect(text).toContain('Booking export stopped');
        expectNoSentinels(text, sentinels);
    });
});
