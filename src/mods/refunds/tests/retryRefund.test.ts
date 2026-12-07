import { describe, expect, it } from 'vitest';
import { seedPaidBooking } from '../../../tests/fixtures/index.js';
import { app, csrfAgent } from '../../auth/tests/auth.helpers.js';
import { waitForRefundSends } from '../service/index.js';
import {
    ADMIN_REFUNDS_URLS,
    adminClient,
    bookingOf,
    customerClient,
    postRetry,
    refundCase,
    refundOf,
    useRefundKit,
} from './refunds.helpers.js';

const kit = useRefundKit();
const refundCalls = (): number => kit.fake.calls.filter((c) => c.op === 'refund').length;

describe('POST /admin/refunds/:id/retry', () => {
    it('moves a failed refund to pending, counts the attempt and answers the row', async () => {
        const c = await refundCase(kit, { status: 'failed', attempts: 1 });
        const admin = await adminClient();

        const res = await postRetry(admin, c.ref).expect(200);

        expect(res.body).toEqual({
            refund: {
                ref: c.ref,
                name: c.booking.name,
                event: { id: String(c.event._id), title: c.event.title },
                amount: 3000,
                paid: 3000,
                reason: 'buyer_cancel',
                status: 'pending',
                updatedAt: expect.any(String),
                attempts: 2,
            },
        });
        const stored = await refundOf(c.ref);
        expect(stored).toMatchObject({ attempts: 2, idempotencyKey: `refund-${c.paymentRef}-2` });
        // the booking itself is not touched
        expect((await bookingOf(c.ref))?.status).toBe('cancelled');
    });

    it('sends the new attempt to the provider in the background and ends refunded', async () => {
        const c = await refundCase(kit, { status: 'failed', attempts: 1 });
        const admin = await adminClient();

        await postRetry(admin, c.ref).expect(200);
        await waitForRefundSends();

        expect(refundCalls()).toBe(1);
        expect(await refundOf(c.ref)).toMatchObject({ status: 'refunded', attempts: 2 });
    });

    it('answers 404 for an unknown reference, a malformed one and a booking without a refund', async () => {
        const admin = await adminClient();
        const plain = await seedPaidBooking();

        for (const ref of ['HHB-000000-0000', 'nonsense', 'HHB-1-1', plain.booking.ref]) {
            const res = await postRetry(admin, ref).expect(404);
            expect(res.body).toEqual({ message: 'Refund not found.' });
        }
        expect(refundCalls()).toBe(0);
    });

    it('answers 409 not_failed for a pending and for a refunded refund', async () => {
        const admin = await adminClient();
        for (const status of ['pending', 'refunded'] as const) {
            const c = await refundCase(kit, { status });

            const res = await postRetry(admin, c.ref).expect(409);

            expect(res.body).toEqual({
                code: 'not_failed',
                message: 'Only a failed refund can be retried.',
            });
            expect(await refundOf(c.ref)).toMatchObject({ status, attempts: 1 });
        }
        expect(refundCalls()).toBe(0);
    });

    it('does not read the body: a body amount changes nothing', async () => {
        const c = await refundCase(kit, { status: 'failed' });
        const admin = await adminClient();

        await admin
            .post(ADMIN_REFUNDS_URLS.retry(c.ref))
            .send({ amount: 999999, status: 'refunded', attempts: 77 })
            .expect(200);

        expect(await refundOf(c.ref)).toMatchObject({ amountCentavos: 300_000, attempts: 2 });
    });

    it('is for administrators with the CSRF token: 401, 403 customer, 403 without the token', async () => {
        const c = await refundCase(kit, { status: 'failed' });
        const admin = await adminClient();

        await (await csrfAgent(app)).post(ADMIN_REFUNDS_URLS.retry(c.ref)).send({}).expect(401);
        await postRetry(await customerClient(), c.ref).expect(403);
        admin.token = undefined;
        await postRetry(admin, c.ref).expect(403);

        expect(await refundOf(c.ref)).toMatchObject({ status: 'failed', attempts: 1 });
        expect(refundCalls()).toBe(0);
    });
});
