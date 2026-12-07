import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../../tests/logCapture.js';
import { adminClient } from '../../events/tests/admin.helpers.js';
import { holdBuyer, insertHoldEvent } from '../../holds/tests/holdRoutes.helpers.js';
import { paymentDocs } from '../../payments/tests/payments.helpers.js';
import { refundsService, waitForRefundSends } from '../../refunds/service/index.js';
import { useRefundKit } from '../../refunds/tests/refunds.helpers.js';
import { bookingsRepository } from '../db/repository/index.js';
import { resumeEventCancels } from '../service/index.js';
import { bookingDocOf, paidOrder, refundDocOf } from './cancel.helpers.js';
import { postEventCancel } from './eventCancel.helpers.js';

const kit = useRefundKit();

const SENTINEL_FIRST = 'SentinelFirstEbs67';
const SENTINEL_EMAIL = 'sentinel-eventcancel-ebs67@example.com';
const SENTINEL_PROVIDER = 'SENTINEL_PROVIDER_TEXT_67';
const SENTINEL_DB = 'SENTINEL_DB_TEXT_67';

// Release gate for the event cancel: the buyers' personal fields, the QR secrets, the admin's
// cookie and CSRF token, and the provider's ids and error text never reach the log, also when an
// item fails (the log names the booking reference and the error class only).
describe('event cancel log output', () => {
    let logs: LogCapture;
    beforeEach(() => {
        logs = captureLogs();
    });
    afterEach(() => {
        logs.restore();
        vi.restoreAllMocks();
    });

    it('logs no qrSecret, QR text, name, e-mail, cookie, CSRF token or provider ids and errors', async () => {
        const event = await insertHoldEvent({ pick: true });
        const buyer = await holdBuyer({
            firstName: SENTINEL_FIRST,
            lastName: 'Cancelled',
            email: SENTINEL_EMAIL,
        });
        const first = await paidOrder([{ tierId: 'ga', qty: 2 }], buyer, event);
        const second = await paidOrder([{ tierId: 'ga', qty: 1 }], buyer, event);
        const secret = (await bookingDocOf(first.ref))?.qrSecret as string;
        const secondSecret = (await bookingDocOf(second.ref))?.qrSecret as string;
        const providerPaymentId = String((await paymentDocs())[0]?.providerPaymentId);
        const admin = await adminClient();
        const cookie = String(admin.cookie);
        const token = String(admin.token);
        // one booking fails inside its transaction with database text, one refund send fails
        const original = bookingsRepository.cancelConfirmed.bind(bookingsRepository);
        vi.spyOn(bookingsRepository, 'cancelConfirmed').mockImplementation((...args) =>
            args[0] === second.ref ? Promise.reject(new Error(SENTINEL_DB)) : original(...args),
        );
        kit.fake.failNextCalls('refund', 1, new Error(SENTINEL_PROVIDER));

        await postEventCancel(admin, event._id).expect(200);
        await waitForRefundSends();
        vi.restoreAllMocks();
        await postEventCancel(admin, event._id).expect(409); // repeat: recovery runs
        await waitForRefundSends();
        await refundsService.reconcile({ staleAfterMs: -1_000 });
        await resumeEventCancels();
        await waitForRefundSends();
        const providerRefundId = String((await refundDocOf(first.ref))?.providerRefundId);

        const text = logs.text();
        expect(text.length).toBeGreaterThan(0);
        expect(text).toContain('Booking cancel failed for one booking of a cancelled event');
        expectNoSentinels(text, [
            secret,
            `HHB1:${first.ref}.${secret}`,
            secondSecret,
            `HHB1:${second.ref}.${secondSecret}`,
            SENTINEL_FIRST,
            SENTINEL_EMAIL,
            SENTINEL_PROVIDER,
            SENTINEL_DB,
            providerPaymentId,
            providerRefundId,
            cookie,
            cookie.split('=')[1] ?? cookie,
            token,
        ]);
        expect(kit.fake.refunds).toHaveLength(2);
    });
});
