import mongoose from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { refundsService } from '../service/index.js';
import {
    ADMIN_REFUNDS_URLS,
    adminClient,
    postRetry,
    refundCase,
    refundOf,
    useRefundKit,
} from './refunds.helpers.js';

const kit = useRefundKit();
const refundCalls = (): number => kit.fake.calls.filter((c) => c.op === 'refund').length;

describe('refund amount (AC2)', () => {
    it('is the captured payment amount, taken from the payment and not from any request', async () => {
        const c = await refundCase(kit, { status: 'failed', attempts: 1 });
        const admin = await adminClient();

        const body = { amount: 1, amountCentavos: 1, refund: { amountCentavos: 1 } };
        await admin.post(ADMIN_REFUNDS_URLS.retry(c.ref)).send(body).expect(200);
        await refundsService.advance(c.ref);

        expect(kit.fake.refunds).toHaveLength(1);
        expect(kit.fake.refunds[0]?.amountCentavos).toBe(c.payment.amountCentavos);
        expect((await refundOf(c.ref)).amountCentavos).toBe(c.payment.amountCentavos);
    });

    it('a refund saved above the captured amount is never sent: it fails as over_paid', async () => {
        const c = await refundCase(kit, { amountCentavos: 300_001 });

        const step = await refundsService.advance(c.ref);

        expect(step).toBe('settled');
        expect(refundCalls()).toBe(0);
        expect(await refundOf(c.ref)).toMatchObject({ status: 'failed' });
    });

    it('retry refuses such a refund with 409 over_paid and writes nothing', async () => {
        const c = await refundCase(kit, { status: 'failed', amountCentavos: 300_001 });
        const admin = await adminClient();

        const res = await postRetry(admin, c.ref).expect(409);

        expect(res.body).toEqual({
            code: 'over_paid',
            message: 'This refund is more than the amount paid, so it cannot be retried.',
        });
        expect(await refundOf(c.ref)).toMatchObject({ status: 'failed', attempts: 1 });
        expect(refundCalls()).toBe(0);
    });

    it('a payment that took no money is never refunded (statechart rule 5)', async () => {
        const c = await refundCase(kit);
        await mongoose.connection
            .collection('payments')
            .updateOne({ _id: c.payment._id }, { $set: { status: 'failed' } });

        await refundsService.advance(c.ref);

        expect(refundCalls()).toBe(0);
        expect(await refundOf(c.ref)).toMatchObject({ status: 'failed' });
    });

    it('a payment settled as amount_mismatch is refunded for the amount the provider took', async () => {
        const c = await refundCase(kit, { amountCentavos: 100 });
        await mongoose.connection
            .collection('payments')
            .updateOne(
                { _id: c.payment._id },
                { $set: { status: 'failed', failureCode: 'amount_mismatch' } },
            );

        await refundsService.advance(c.ref);

        expect(kit.fake.refunds.map((r) => r.amountCentavos)).toEqual([100]);
        expect(await refundOf(c.ref)).toMatchObject({ status: 'refunded' });
    });

    it('the provider is called outside every MongoDB transaction', async () => {
        const c = await refundCase(kit, { attempts: 0, reason: 'late_payment' });
        let open = 0;
        const real = mongoose.connection.transaction.bind(mongoose.connection);
        const spy = vi
            .spyOn(mongoose.connection, 'transaction')
            .mockImplementation(async (fn, options) => {
                open += 1;
                try {
                    return await real(fn, options);
                } finally {
                    open -= 1;
                }
            });
        const seen: number[] = [];
        const send = kit.fake.refund.bind(kit.fake);
        kit.fake.refund = async (input) => {
            seen.push(open);
            return send(input);
        };
        const read = kit.fake.retrieveRefund.bind(kit.fake);
        kit.fake.retrieveRefund = async (id) => {
            seen.push(open);
            return read(id);
        };
        kit.fake.pendingRefunds = true;

        await refundsService.advance(c.ref);
        await refundsService.advance(c.ref);

        expect(seen).toHaveLength(2);
        expect(seen.every((n) => n === 0)).toBe(true);
        spy.mockRestore();
    });
});
