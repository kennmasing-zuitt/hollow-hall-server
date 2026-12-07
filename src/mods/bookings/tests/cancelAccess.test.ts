import { describe, expect, it } from 'vitest';
import { holdBuyer } from '../../holds/tests/holdRoutes.helpers.js';
import { adminClient } from '../../events/tests/admin.helpers.js';
import { anonClient } from '../../payments/tests/payments.helpers.js';
import { waitForRefundSends } from '../../refunds/service/index.js';
import { useRefundKit } from '../../refunds/tests/refunds.helpers.js';
import { bookingDocOf, paidOrder, postCancel } from './cancel.helpers.js';

const kit = useRefundKit();
const NOT_FOUND = { message: 'Booking not found.' };

const untouched = async (ref: string): Promise<void> => {
    expect(await bookingDocOf(ref)).toMatchObject({ status: 'confirmed' });
    expect((await bookingDocOf(ref))?.refund).toBeUndefined();
    expect(kit.fake.refunds).toHaveLength(0);
};

describe('POST /bookings/:id/cancel access', () => {
    it('401 without a signed-in session', async () => {
        const order = await paidOrder();

        const res = await postCancel(await anonClient(), order.ref).expect(401);

        expect(res.body).toMatchObject({ message: expect.any(String) });
        await untouched(order.ref);
    });

    it('403 without the CSRF token, and nothing changes', async () => {
        const order = await paidOrder();
        order.buyer.client.token = undefined;

        await postCancel(order.buyer.client, order.ref).expect(403);

        await untouched(order.ref);
    });

    it('404 for another customer: the same answer as an unknown reference', async () => {
        const order = await paidOrder();
        const other = await holdBuyer({ email: 'other-canceller@example.com' });

        const res = await postCancel(other.client, order.ref).expect(404);

        expect(res.body).toEqual(NOT_FOUND);
        await untouched(order.ref);
    });

    it('404 for an admin who does not own the booking', async () => {
        const order = await paidOrder();

        const res = await postCancel(await adminClient(), order.ref).expect(404);

        expect(res.body).toEqual(NOT_FOUND);
        await untouched(order.ref);
    });

    it('404 for an unknown reference and for text that cannot be a reference', async () => {
        const order = await paidOrder();

        for (const ref of ['HHB-000000-0000', 'nope', 'HHB-1-1', '%00']) {
            const res = await postCancel(order.buyer.client, ref).expect(404);
            expect(res.body).toEqual(NOT_FOUND);
        }
        await untouched(order.ref);
        await waitForRefundSends();
    });
});
