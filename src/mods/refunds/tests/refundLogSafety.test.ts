import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../../tests/logCapture.js';
import { bookingsService } from '../../bookings/service/index.js';
import { ProviderRejectedError } from '../../payments/service/index.js';
import { refundsService, waitForRefundSends } from '../service/index.js';
import {
    ADMIN_REFUNDS_URLS,
    adminClient,
    postRetry,
    refundCase,
    useRefundKit,
} from './refunds.helpers.js';

const kit = useRefundKit();

const NAME = 'SentinelBuyerNameEbs65';
const EMAIL = 'sentinel-buyer-ebs65@example.com';
const PROVIDER_TEXT = 'SENTINEL-PROVIDER-TEXT-ebs65';
const DB_TEXT = 'SENTINEL-DB-TEXT-ebs65';

// Release gate: the provider's refund id, our idempotency keys, the buyer's name and e-mail, a
// provider's own error text, the cookie and the CSRF token never reach the log: not on a send, a
// timeout, a refusal, a failed refund, a retry, a list, a refused request or a step that throws.
describe('refund log output', () => {
    let logs: LogCapture;
    beforeEach(() => {
        logs = captureLogs();
    });
    afterEach(() => {
        logs.restore();
        vi.restoreAllMocks();
    });

    it('logs no provider id, key, buyer field or provider text on any refund path', async () => {
        const admin = await adminClient();
        const csrf = admin.token as string;
        const cookie = admin.cookie as string;
        const sentinels: string[] = [
            NAME,
            EMAIL,
            PROVIDER_TEXT,
            DB_TEXT,
            csrf,
            cookie,
            cookie.split('=')[1] as string,
        ];

        const make = async (options: Parameters<typeof refundCase>[1]) => {
            const c = await refundCase(kit, options);
            await mongoose.connection
                .collection('bookings')
                .updateOne({ ref: c.ref }, { $set: { name: NAME, email: EMAIL } });
            return c;
        };

        // a provider that throws its own text (a bug, not a timeout), then success
        kit.fake.failNextCalls('refund', 1, new Error(PROVIDER_TEXT));
        const a = await make({ attempts: 1 });
        refundsService.trackSend(a.ref);
        await waitForRefundSends();
        await refundsService.advance(a.ref);
        // a refusal with provider text, a failed refund and a retry of it
        kit.fake.failNextCalls(
            'refund',
            1,
            new ProviderRejectedError('refund_refused', PROVIDER_TEXT),
        );
        const b = await make({ attempts: 1 });
        await refundsService.advance(b.ref);
        await postRetry(admin, b.ref).expect(200);
        await waitForRefundSends();
        kit.fake.failNextRefund();
        const c = await make({ attempts: 1 });
        await refundsService.advance(c.ref);
        // reads, a refused retry and a bad request
        await admin.get(ADMIN_REFUNDS_URLS.list).expect(200);
        await postRetry(admin, a.ref).expect(409);
        await admin.get(`${ADMIN_REFUNDS_URLS.list}?status=bogus`).expect(422);
        // a step that throws with database text: logged by name and code only
        const d = await make({ attempts: 1 });
        vi.spyOn(bookingsService, 'settleRefund').mockRejectedValueOnce(new Error(DB_TEXT));
        refundsService.trackSend(d.ref);
        await waitForRefundSends();

        sentinels.push(...kit.fake.refunds.map((r) => r.id));
        for (const ref of [a, b, c, d]) {
            sentinels.push(`refund-${ref.paymentRef}-1`, `refund-${ref.paymentRef}-2`);
            sentinels.push(String(ref.payment.providerPaymentId), String(ref.payment._id));
        }
        const text = logs.text();
        expect(text.length).toBeGreaterThan(0);
        expect(text).toContain('Refund step failed');
        expectNoSentinels(text, sentinels);
    });
});
