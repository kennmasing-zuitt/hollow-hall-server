import mongoose from 'mongoose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../../tests/logCapture.js';
import { HOLDS_URLS } from '../rest/v1/paths.js';
import {
    createdHold,
    holdBuyer,
    insertHoldEvent,
    postHold,
    single,
    withLines,
} from './holdRoutes.helpers.js';

const FIRST = 'SentinelFirstEbs61';
const LAST = 'SentinelLastEbs61';
const EMAIL = 'sentinel-holder-ebs61@example.com';
const MOBILE = '+639170006161';
const KEY = 'SENTINEL-IDEMPOTENCY-KEY-ebs61';
const BAD_KEY = `SENTINEL-BADKEY-ebs61-${'k'.repeat(120)}`;

// Release gate: the purchaser's personal fields, the cookie, the CSRF token and the
// Idempotency-Key never reach the log, on success, replay, validation errors and conflicts.
describe('hold log output', () => {
    let logs: LogCapture;
    beforeEach(() => {
        logs = captureLogs();
    });
    afterEach(() => {
        logs.restore();
    });

    it('logs no purchaser data, cookie, CSRF token or idempotency key on any hold route', async () => {
        const event = await insertHoldEvent();
        const { client, userId } = await holdBuyer({
            firstName: FIRST,
            lastName: LAST,
            email: EMAIL,
        });
        await mongoose.connection
            .collection('users')
            .updateOne({ _id: new mongoose.Types.ObjectId(userId) }, { $set: { mobile: MOBILE } });
        const csrf = client.token as string;
        const cookie = client.cookie as string;

        const made = await createdHold(client, single(event, 'ga', 2), KEY);
        await postHold(client, single(event, 'ga', 2), KEY).expect(200);
        await postHold(client, single(event, 'ga', 9)).expect(422);
        await postHold(client, withLines(event, [{ tierId: 'nope', qty: 1 }])).expect(409);
        await postHold(client, single(event, 'ga', 1), BAD_KEY).expect(422);
        await client.get(HOLDS_URLS.byId(made.id)).expect(200);
        await client
            .put(HOLDS_URLS.byId(made.id))
            .send({ lines: [{ tierId: 'ga', qty: 3 }] })
            .expect(200);
        await client.delete(HOLDS_URLS.byId(made.id)).expect(204);
        await client
            .put(HOLDS_URLS.byId(made.id))
            .send({ lines: [{ tierId: 'ga', qty: 1 }] })
            .expect(410);
        client.token = 'wrong-token-SENTINEL-CSRF-ebs61';
        await postHold(client, single(event, 'ga', 1)).expect(403);

        const text = logs.text();
        expect(text.length).toBeGreaterThan(0);
        expectNoSentinels(text, [
            FIRST,
            LAST,
            EMAIL,
            MOBILE,
            KEY,
            BAD_KEY.slice(0, 40),
            csrf,
            cookie,
            cookie.split('=')[1] as string,
            'wrong-token-SENTINEL-CSRF-ebs61',
        ]);
    });
});
