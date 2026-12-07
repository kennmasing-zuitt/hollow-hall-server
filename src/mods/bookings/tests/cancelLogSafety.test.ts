import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../../tests/logCapture.js';
import { holdBuyer } from '../../holds/tests/holdRoutes.helpers.js';
import { paymentDocs } from '../../payments/tests/payments.helpers.js';
import { refundsService, waitForRefundSends } from '../../refunds/service/index.js';
import { useRefundKit } from '../../refunds/tests/refunds.helpers.js';
import mongoose from 'mongoose';
import { bookingDocOf, paidOrder, postCancel, refundDocOf } from './cancel.helpers.js';

const kit = useRefundKit();

const SENTINEL_FIRST = 'SentinelFirstEbs66';
const SENTINEL_EMAIL = 'sentinel-canceller-ebs66@example.com';
const SENTINEL_PROVIDER = 'SENTINEL_PROVIDER_TEXT_66';

// Release gate for the cancel: the QR secret, the buyer's personal fields, the session cookie, the
// CSRF token and the provider's ids and error text never reach the log, on the success, repeat,
// foreign-owner and provider-failure paths.
describe('cancel log output', () => {
    let logs: LogCapture;
    beforeEach(() => {
        logs = captureLogs();
    });
    afterEach(() => {
        logs.restore();
    });

    it('logs no qrSecret, QR text, name, e-mail, cookie, CSRF token or provider ids and errors', async () => {
        const buyer = await holdBuyer({
            firstName: SENTINEL_FIRST,
            lastName: 'Canceller',
            email: SENTINEL_EMAIL,
        });
        const order = await paidOrder([{ tierId: 'ga', qty: 2 }], buyer);
        const secret = (await bookingDocOf(order.ref))?.qrSecret as string;
        expect(secret).toMatch(/^[2-9A-HJKMNP-TV-Z]{6}$/);
        const providerPaymentId = String((await paymentDocs())[0]?.providerPaymentId);
        const cookie = String(buyer.client.cookie);
        const token = String(buyer.client.token);
        kit.fake.failNextCalls('refund', 1, new Error(SENTINEL_PROVIDER));

        await postCancel(buyer.client, order.ref).expect(200); // provider down: logged by name only
        await waitForRefundSends();
        await postCancel(buyer.client, order.ref).expect(409); // repeat
        const other = await holdBuyer({ email: 'other-ebs66@example.com' });
        await postCancel(other.client, order.ref).expect(404); // foreign owner
        // a cancel that aborts (a tier is gone) logs the failure without any personal field
        const broken = await paidOrder([{ tierId: 'ga', qty: 1 }], buyer);
        await mongoose.connection
            .collection('events')
            .updateOne({ _id: broken.event._id }, { $set: { tiers: [] } });
        await postCancel(buyer.client, broken.ref).expect(500);
        // the provider comes back: the refund is sent, and its ids are logged nowhere
        await refundsService.reconcile({ staleAfterMs: -1_000 });
        const providerRefundId = String((await refundDocOf(order.ref))?.providerRefundId);

        const text = logs.text();
        expect(text.length).toBeGreaterThan(0);
        expectNoSentinels(text, [
            secret,
            `HHB1:${order.ref}.${secret}`,
            SENTINEL_FIRST,
            SENTINEL_EMAIL,
            SENTINEL_PROVIDER,
            providerPaymentId,
            providerRefundId,
            cookie,
            cookie.split('=')[1] ?? cookie,
            token,
        ]);
    });
});
