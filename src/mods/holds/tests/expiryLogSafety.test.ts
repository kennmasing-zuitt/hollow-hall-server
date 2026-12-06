import mongoose from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../../tests/logCapture.js';
import { eventsService } from '../../events/service/index.js';
import { holdsService, startHoldExpiryTimer } from '../service/index.js';
import { gaLine, insertEventWithHeld } from './holds.helpers.js';

const FIRST = 'SentinelFirstEbs62';
const LAST = 'SentinelLastEbs62';
const EMAIL = 'sentinel-holder-ebs62@example.com';
const MOBILE = '+639****6262';
const KEY = 'SENTINEL-IDEMPOTENCY-KEY-ebs62';
const URI = 'mongodb://SENTINELUSER:SENTINELPW@db.internal:27017/x';
const MESSAGE = 'SENTINEL raw error message';

let logs: LogCapture;
beforeEach(() => {
    logs = captureLogs();
});
afterEach(() => {
    logs.restore();
    vi.restoreAllMocks();
});

// Release gate (EBS-62): a scan that ends holds, and one that fails, log no purchaser data, user
// id, idempotency key, connection string or raw error message. The hold id is allowed.
describe('hold expiry log output', () => {
    it('logs counts and ids only, on success and on failure', async () => {
        const userId = new mongoose.Types.ObjectId();
        const purchaser = { name: `${FIRST} ${LAST}`, email: EMAIL, mobile: MOBILE };
        const overdue = (): Date => new Date(Date.now() - 60_000);
        const ended = await insertEventWithHeld([gaLine(2)], {
            userId,
            purchaser,
            expiresAt: overdue(),
        });
        await mongoose.connection
            .collection('holds')
            .updateOne({ _id: ended.hold._id }, { $set: { idempotencyKey: KEY } });
        const failing = await insertEventWithHeld([gaLine(1)], {
            userId,
            purchaser,
            expiresAt: overdue(),
        });

        // A scan that ends the first hold (the timer logs the count) ...
        const first = startHoldExpiryTimer({
            intervalMs: 60_000,
            run: () => holdsService.expireOverdue({ now: ended.hold.expiresAt }),
        });
        await first.stop();
        // ... then a scan whose write fails with a message full of secrets
        vi.spyOn(eventsService, 'returnStock').mockRejectedValue(
            Object.assign(new Error(`${MESSAGE} ${URI} ${EMAIL}`), { code: 'ECONNREFUSED' }),
        );
        const failed = await holdsService.expireOverdue();
        // ... and a whole run that fails
        const second = startHoldExpiryTimer({
            intervalMs: 60_000,
            run: () => Promise.reject(new Error(`${MESSAGE} ${URI}`)),
        });
        await second.stop();

        expect(failed.failed).toBe(1);
        const text = logs.text();
        expect(text).toContain('Hold expiry: 1 expired');
        expect(text).toContain('Hold expiry failed for one hold');
        expect(text).toContain(String(failing.hold._id));
        expect(text).toContain('Hold expiry run failed');
        expect(text).toContain('ECONNREFUSED');
        expectNoSentinels(text, [
            FIRST,
            LAST,
            EMAIL,
            MOBILE,
            KEY,
            String(userId),
            URI,
            'SENTINELPW',
            'SENTINELUSER',
            MESSAGE,
        ]);
    });
});
