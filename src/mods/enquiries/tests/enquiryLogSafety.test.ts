import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../../tests/logCapture.js';
import { adminClient } from '../../events/tests/admin.helpers.js';
import {
    ADMIN_ENQUIRIES_URLS,
    ENQUIRIES_URLS,
    buyer,
    enquiryBody,
    insertSkyboxEvent,
} from './enquiries.helpers.js';

const SENTINEL_FIRST = 'SentinelFirstEbs68';
const SENTINEL_LAST = 'SentinelLastEbs68';
const SENTINEL_EMAIL = 'sentinel-buyer-ebs68@example.com';
const SENTINEL_MOBILE_TYPED = '0917 555 6868';
const SENTINEL_MOBILE_STORED = '+639175556868';
const SENTINEL_BAD_MOBILE = 'SENTINEL-BADMOBILE-ebs68';
const SENTINEL_NOTES = 'SENTINEL-NOTES-ebs68';
const SENTINEL_COMPANY = 'SENTINEL-COMPANY-ebs68';
const SENTINEL_LONG_NOTES = `SENTINEL-LONG-ebs68-${'x'.repeat(500)}`;

// Release gate: the buyer's personal fields never reach the log, on the 201, the 422, the 409 and
// the admin reads.
describe('enquiry log output', () => {
    let logs: LogCapture;
    beforeEach(() => {
        logs = captureLogs();
    });
    afterEach(() => {
        logs.restore();
    });

    it('logs no name, e-mail, mobile, notes or company on create, validation errors, conflicts and admin reads', async () => {
        const event = await insertSkyboxEvent();
        const { client } = await buyer({
            firstName: SENTINEL_FIRST,
            lastName: SENTINEL_LAST,
            email: SENTINEL_EMAIL,
        });
        const admin = await adminClient();

        const created = await client
            .post(ENQUIRIES_URLS.create)
            .send(
                enquiryBody(event, {
                    mobile: SENTINEL_MOBILE_TYPED,
                    notes: SENTINEL_NOTES,
                    company: SENTINEL_COMPANY,
                }),
            )
            .expect(201);
        const ref = (created.body as { enquiry: { ref: string } }).enquiry.ref;
        await client
            .post(ENQUIRIES_URLS.create)
            .send(enquiryBody(event, { mobile: SENTINEL_BAD_MOBILE, notes: SENTINEL_LONG_NOTES }))
            .expect(422);
        await client
            .post(ENQUIRIES_URLS.create)
            .send(
                enquiryBody(event, {
                    tierId: 'ga',
                    notes: SENTINEL_NOTES,
                    mobile: SENTINEL_MOBILE_TYPED,
                }),
            )
            .expect(409);
        await admin.get(ADMIN_ENQUIRIES_URLS.list).expect(200);
        await admin.get(ADMIN_ENQUIRIES_URLS.byRef(ref)).expect(200);

        const text = logs.text();
        expect(text.length).toBeGreaterThan(0);
        expectNoSentinels(text, [
            SENTINEL_FIRST,
            SENTINEL_LAST,
            `${SENTINEL_FIRST} ${SENTINEL_LAST}`,
            SENTINEL_EMAIL,
            SENTINEL_MOBILE_TYPED,
            SENTINEL_MOBILE_STORED,
            SENTINEL_BAD_MOBILE,
            SENTINEL_NOTES,
            SENTINEL_COMPANY,
            SENTINEL_LONG_NOTES.slice(0, 40),
        ]);
    });
});
