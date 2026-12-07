import { describe, expect, it } from 'vitest';
import {
    CARD,
    PAYMENTS_URLS,
    anonClient,
    bookingDocs,
    checkout,
    paymentDocs,
    startPay,
    startedPayment,
    usePaymentKit,
} from './payments.helpers.js';

const kit = usePaymentKit();

describe('CSRF and sign-in on the payment routes', () => {
    it.each([
        ['no token', undefined],
        ['a stale token', 'not-the-token-of-this-session'],
    ])('answers 403 to POST with %s and writes nothing', async (_name, token) => {
        const c = await checkout();
        const good = c.buyer.client.token;

        c.buyer.client.token = token;
        await startPay(c.buyer.client, c.hold.id, CARD).expect(403);
        c.buyer.client.token = good;

        expect(await paymentDocs()).toHaveLength(0);
        expect(kit.fake.calls.filter((call) => call.op === 'createPayment')).toHaveLength(0);
    });

    it('does not need a token to read options or a payment', async () => {
        const c = await checkout();
        const started = await startedPayment(c);
        c.buyer.client.token = undefined;

        await c.buyer.client.get(PAYMENTS_URLS.options(c.hold.id)).expect(200);
        await c.buyer.client.get(PAYMENTS_URLS.byId(started.id)).expect(200);
    });

    it('is 401 for all three routes when signed out, and starts nothing', async () => {
        const c = await checkout();
        const started = await startedPayment(c);
        const anon = await anonClient();

        await anon.get(PAYMENTS_URLS.options(c.hold.id)).expect(401);
        await anon.post(PAYMENTS_URLS.start(c.hold.id)).send(CARD).expect(401);
        await anon.get(PAYMENTS_URLS.byId(started.id)).expect(401);
        expect(await paymentDocs()).toHaveLength(1);
        expect(await bookingDocs()).toHaveLength(0);
    });

    it('serves the same routes under /api/v2 (the v1 router answers)', async () => {
        const c = await checkout();

        await c.buyer.client.get(`/api/v2/holds/${c.hold.id}/payment-options`).expect(200);
    });
});
