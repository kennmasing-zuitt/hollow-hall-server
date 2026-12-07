import { describe, expect, it } from 'vitest';
import { FakePaymentProvider } from '../provider/fakeProvider.js';
import { PayMongoProvider } from '../provider/paymongo.js';
import { runPaymentProof } from '../service/paymentProof.js';

const noWait = async (): Promise<void> => undefined;

describe('runPaymentProof (npm run payments:proof)', () => {
    it('takes one test payment to success, refunds it, and compares amount and currency', async () => {
        const fake = new FakePaymentProvider();

        const result = await runPaymentProof(fake, {
            cardToken: 'tok_test_ok_proof',
            sleep: noWait,
        });

        expect(result).toMatchObject({
            provider: 'fake',
            testMode: true,
            missingMethods: [],
            payment: { amountCentavos: 2000, currency: 'PHP', status: 'succeeded' },
            amountMatches: true,
            currencyMatches: true,
            refund: { status: 'succeeded', amountCentavos: 2000 },
            ok: true,
        });
        expect(fake.refunds).toHaveLength(1);
        expect(fake.calls.map((c) => c.op)).toEqual([
            'capabilities',
            'createPayment',
            'retrieve',
            'refund',
        ]);
    });

    it('needs only the ways to pay it is told to need (Stripe: card only)', async () => {
        const cardOnly = new FakePaymentProvider({ methods: ['card'] });

        const asked = await runPaymentProof(cardOnly, {
            cardToken: 'tok_test_ok_proof',
            needed: ['card'],
            sleep: noWait,
        });
        const defaults = await runPaymentProof(new FakePaymentProvider({ methods: ['card'] }), {
            cardToken: 'tok_test_ok_proof',
            sleep: noWait,
        });

        expect(asked).toMatchObject({ missingMethods: [], ok: true });
        expect(defaults).toMatchObject({ missingMethods: ['gcash', 'maya'], ok: false });
    });

    it('shortens provider ids', async () => {
        const result = await runPaymentProof(new FakePaymentProvider(), {
            cardToken: 'tok_test_ok_proof',
            sleep: noWait,
        });

        expect(result.payment.id).toMatch(/^pay_fake\.\.\.[0-9a-f]{4}$/);
    });

    it('reports a way to pay the account does not offer, and is not ok', async () => {
        const fake = new FakePaymentProvider({ methods: ['card'] });

        const result = await runPaymentProof(fake, {
            cardToken: 'tok_test_ok_proof',
            sleep: noWait,
        });

        expect(result.missingMethods).toEqual(['gcash', 'maya']);
        expect(result.ok).toBe(false);
    });

    it('fails when the payment does not succeed, and does not refund', async () => {
        const fake = new FakePaymentProvider();

        await expect(
            runPaymentProof(fake, { cardToken: 'tok_test_declined_proof', sleep: noWait }),
        ).rejects.toThrow('ended as failed');
        expect(fake.refunds).toHaveLength(0);
    });

    it('stops waiting for a payment that never ends', async () => {
        await expect(
            runPaymentProof(new FakePaymentProvider(), {
                cardToken: 'tok_test_pending_proof',
                waitMs: 4,
                pollMs: 2,
                sleep: noWait,
            }),
        ).rejects.toThrow('ended as processing');
    });

    it('is test mode only: a live key cannot even build the provider', () => {
        expect(
            () =>
                new PayMongoProvider({ secretKey: 'sk_live_x', returnUrlBase: 'https://hh.test' }),
        ).toThrow('test mode only');
    });
});
