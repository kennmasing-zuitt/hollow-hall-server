import mongoose from 'mongoose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newId } from '../../../tests/fixtures/index.js';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../../tests/logCapture.js';
import { ADMIN_EVENTS_URLS, adminClient, createDraft, fullBody } from './admin.helpers.js';

const title = 'SentinelTitleEbs59';
const venue = 'SentinelVenueEbs59';
const description = 'SentinelDescriptionEbs59';
const tierName = 'SentinelTierNameEbs59';
const query = 'SentinelQueryEbs59';

// Release gate: what an administrator types into an event never reaches the log, and neither do
// the session id or the CSRF token, on the success, validation, conflict and 404 paths.
describe('admin events log output', () => {
    let logs: LogCapture;
    beforeEach(() => {
        logs = captureLogs();
    });
    afterEach(() => {
        logs.restore();
    });

    it('logs no event text, search text, session id or CSRF token', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin);
        const id = String(draft.id);

        await admin.get(`${ADMIN_EVENTS_URLS.list}?q=${query}`).expect(200);
        await admin.get(`${ADMIN_EVENTS_URLS.list}?q=${query}&status=bogus`).expect(422);
        await admin
            .patch(ADMIN_EVENTS_URLS.byId(id))
            .send(fullBody({ title, venue, description }))
            .expect(200);
        await admin
            .patch(ADMIN_EVENTS_URLS.byId(id))
            .send({ title, tiers: [{ name: tierName, type: 'ga', price: 0, quantity: 1 }] })
            .expect(422);
        await admin.post(ADMIN_EVENTS_URLS.publish(id)).expect(200);
        // 409: a tier with tickets sold cannot be removed
        await mongoose.connection
            .collection('events')
            .updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { 'tiers.0.sold': 2 } });
        await admin
            .patch(ADMIN_EVENTS_URLS.byId(id))
            .send({ title, tiers: [{ name: tierName, type: 'vip', price: 10, quantity: 1 }] })
            .expect(409);
        await admin
            .patch(ADMIN_EVENTS_URLS.byId(String(newId())))
            .send({ title })
            .expect(404);

        expect(logs.text()).toContain('Request finished');
        expectNoSentinels(logs.text(), [
            title,
            venue,
            description,
            tierName,
            query,
            admin.sid ?? 'no-sid',
            admin.token ?? 'no-token',
        ]);
    });
});
