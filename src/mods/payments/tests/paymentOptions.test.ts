import { describe, expect, it } from 'vitest';
import { setPaymentProvider } from '../provider/selectProvider.js';
import { FakePaymentProvider } from '../provider/fakeProvider.js';
import { PAYMENTS_URLS, checkout, holdBuyer, usePaymentKit } from './payments.helpers.js';

const kit = usePaymentKit();

describe('GET /holds/:id/payment-options', () => {
    it('answers the provider, its label, test mode and the methods the provider offers', async () => {
        const { buyer, hold } = await checkout();

        const res = await buyer.client.get(PAYMENTS_URLS.options(hold.id)).expect(200);

        expect(res.body).toEqual({
            provider: 'fake',
            providerLabel: 'Test payments',
            testMode: true,
            methods: ['gcash', 'maya', 'card'],
        });
    });

    it('takes the methods from the provider, not from a constant', async () => {
        setPaymentProvider(new FakePaymentProvider({ methods: ['card'] }));
        const { buyer, hold } = await checkout();

        const res = await buyer.client.get(PAYMENTS_URLS.options(hold.id)).expect(200);

        expect((res.body as { methods: string[] }).methods).toEqual(['card']);
    });

    it('asks the provider once for ten minutes (cached)', async () => {
        const { buyer, hold } = await checkout();
        await buyer.client.get(PAYMENTS_URLS.options(hold.id)).expect(200);
        await buyer.client.get(PAYMENTS_URLS.options(hold.id)).expect(200);

        expect(kit.fake.calls.filter((c) => c.op === 'capabilities')).toHaveLength(1);
    });

    it("is 404 for another user's hold, a missing hold and a malformed id", async () => {
        const { hold } = await checkout();
        const other = await holdBuyer();

        await other.client.get(PAYMENTS_URLS.options(hold.id)).expect(404);
        await other.client.get(PAYMENTS_URLS.options('65f0000000000000000000ff')).expect(404);
        await other.client.get(PAYMENTS_URLS.options('not-an-id')).expect(404);
    });

    it('is 401 without a session', async () => {
        const { hold, buyer } = await checkout();
        buyer.client.cookie = undefined;

        await buyer.client.get(PAYMENTS_URLS.options(hold.id)).expect(401);
    });

    it('is 503 when the provider does not answer, and offers no method it has not verified', async () => {
        const { buyer, hold } = await checkout();
        kit.fake.failNextCalls('capabilities');

        const res = await buyer.client.get(PAYMENTS_URLS.options(hold.id)).expect(503);

        expect(res.body).toEqual({
            message: 'Payments are not available right now. Try again later.',
        });
    });
});
