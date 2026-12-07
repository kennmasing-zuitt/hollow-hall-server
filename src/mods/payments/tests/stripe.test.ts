import { describe, expect, it } from 'vitest';
import { isStripeTestKey } from '../../../core/config/utils/validators.js';
import {
    ProviderRejectedError,
    ProviderUnavailableError,
    type CreatePaymentInput,
} from '../provider/provider.types.js';
import { StripeProvider } from '../provider/stripe.js';
import { toStripePayment } from '../provider/stripe.map.js';

// Built from parts so no key-shaped literal sits in the source
const KEY = ['rkcs', 'test', 'UNITKEY0001'].join('_');

interface Seen {
    method: string;
    url: string;
    headers: Record<string, string>;
    form: Record<string, string>;
}

// A local stand-in for api.stripe.com: answers from a script and records what was sent
function stub(answers: { status?: number; json?: unknown; throws?: boolean }[]) {
    const seen: Seen[] = [];
    const fetchStub = (async (url: string | URL | Request, init?: RequestInit) => {
        seen.push({
            method: String(init?.method),
            url: String(url),
            headers: init?.headers as Record<string, string>,
            form: Object.fromEntries(new URLSearchParams(String(init?.body ?? ''))),
        });
        const answer = answers.shift() ?? { status: 500 };
        if (answer.throws) throw new Error('ECONNRESET with SENTINEL-NETWORK-TEXT');
        return new Response(JSON.stringify(answer.json ?? {}), { status: answer.status ?? 200 });
    }) as typeof fetch;
    return { seen, provider: new StripeProvider({ secretKey: KEY, fetch: fetchStub }) };
}

const intent = (extra: Record<string, unknown> = {}, id = 'pi_1') => ({
    id,
    amount: 150_000,
    currency: 'php',
    status: 'requires_confirmation',
    latest_charge: null,
    ...extra,
});

const input: CreatePaymentInput = {
    attemptId: 'attempt-1',
    idempotencyKey: 'idem-1',
    amountCentavos: 150_000,
    currency: 'PHP',
    method: 'card',
    token: 'pm_card_visa',
    reference: 'HHP-261207-0001',
    description: 'Hollow Hall tickets',
};

const stripeError = (error: Record<string, unknown>) => ({ error });

describe('Stripe keys (test mode only)', () => {
    it.each([
        ['sk', 'test'],
        ['rk', 'test'],
        ['rkcs', 'test'],
    ])('accepts %s_test_', (kind, mode) => {
        const key = [kind, mode, 'abc'].join('_');
        expect(isStripeTestKey(key)).toBe(true);
        expect(() => new StripeProvider({ secretKey: key })).not.toThrow();
    });

    it.each([
        ['sk', 'live'],
        ['rk', 'live'],
        ['rkcs', 'live'],
        ['pk', 'test'],
        ['sk', 'test', 'abc', 'live', 'x'],
    ])('refuses %s', (...parts) => {
        const key = [...parts, 'abc'].join('_');
        expect(isStripeTestKey(key)).toBe(false);
        expect(() => new StripeProvider({ secretKey: key })).toThrow(/test mode only/);
    });

    it('refuses an empty key, and the error never holds the key', () => {
        expect(() => new StripeProvider({ secretKey: '' })).toThrow(/test mode only/);
        const live = ['sk', 'live', 'SECRETVALUE'].join('_');
        let message = '';
        try {
            new StripeProvider({ secretKey: live });
        } catch (err) {
            message = (err as Error).message;
        }
        expect(message).toMatch(/test mode only/);
        expect(message).not.toContain('SECRETVALUE');
    });

    it('says it is in test mode and is called stripe', () => {
        expect(stub([]).provider).toMatchObject({ name: 'stripe', testMode: true });
    });
});

describe('StripeProvider.createPayment', () => {
    it('sends centavos, php and automatic payment methods with redirects off, then confirms with the token', async () => {
        const { provider, seen } = stub([
            { json: intent() },
            { json: intent({ status: 'succeeded', latest_charge: 'ch_1' }) },
        ]);
        const order: string[] = [];

        const payment = await provider.createPayment({
            ...input,
            onIntent: (id) => {
                order.push(`onIntent:${id}:after-${seen.length}-calls`);
            },
        });

        expect(order).toEqual(['onIntent:pi_1:after-1-calls']);
        const [create, confirm] = seen;
        expect(create?.url).toBe('https://api.stripe.com/v1/payment_intents');
        expect(create?.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
        expect(create?.headers['Idempotency-Key']).toBe('attempt-1:intent');
        expect(create?.headers.Authorization).toBe(`Bearer ${KEY}`);
        expect(create?.form).toEqual({
            amount: '150000',
            currency: 'php',
            description: 'Hollow Hall tickets',
            'metadata[reference]': 'HHP-261207-0001',
            'metadata[idempotency_key]': 'idem-1',
            'automatic_payment_methods[enabled]': 'true',
            'automatic_payment_methods[allow_redirects]': 'never',
        });
        expect(Object.keys(create?.form ?? {}).join()).not.toContain('payment_method_types');
        expect(confirm?.url).toBe('https://api.stripe.com/v1/payment_intents/pi_1/confirm');
        expect(confirm?.headers['Idempotency-Key']).toBe('attempt-1:confirm');
        expect(confirm?.form).toEqual({ payment_method: 'pm_card_visa' });
        expect(payment).toMatchObject({
            id: 'pi_1',
            status: 'succeeded',
            amountCentavos: 150_000,
            currency: 'PHP',
        });
    });

    it('sends different Stripe keys for two attempts that share one client key', async () => {
        const { provider, seen } = stub([
            { json: intent() },
            { json: intent({ status: 'succeeded' }) },
            { json: intent({}, 'pi_2') },
            { json: intent({ status: 'succeeded' }, 'pi_2') },
        ]);

        await provider.createPayment({ ...input, attemptId: 'attempt-A' });
        await provider.createPayment({ ...input, attemptId: 'attempt-B' });

        expect(seen.map((call) => call.headers['Idempotency-Key'])).toEqual([
            'attempt-A:intent',
            'attempt-A:confirm',
            'attempt-B:intent',
            'attempt-B:confirm',
        ]);
    });

    it('sends the same Stripe keys when the same attempt is sent again', async () => {
        const { provider, seen } = stub([{ json: intent() }, { json: intent() }]);

        await provider.createPayment(input).catch(() => undefined);
        await provider.createPayment(input).catch(() => undefined);

        const keys = seen.map((call) => call.headers['Idempotency-Key']);
        expect(keys[0]).toBe(keys[2]);
    });

    it('never confirms when onIntent throws (the id was not saved)', async () => {
        const { provider, seen } = stub([{ json: intent() }]);

        await expect(
            provider.createPayment({
                ...input,
                onIntent: () => {
                    throw new Error('not saved');
                },
            }),
        ).rejects.toThrow('not saved');

        expect(seen).toHaveLength(1);
    });

    it('refuses GCash, Maya and a missing token before any call', async () => {
        const { provider, seen } = stub([]);

        await expect(provider.createPayment({ ...input, method: 'gcash' })).rejects.toMatchObject({
            failureCode: 'method_unavailable',
        });
        await expect(provider.createPayment({ ...input, method: 'maya' })).rejects.toMatchObject({
            failureCode: 'method_unavailable',
        });
        await expect(provider.createPayment({ ...input, token: undefined })).rejects.toMatchObject({
            failureCode: 'invalid_token',
        });

        expect(seen).toHaveLength(0);
    });

    it.each([
        [
            402,
            { type: 'card_error', code: 'card_declined', decline_code: 'generic_decline' },
            'card_declined',
        ],
        [
            402,
            { type: 'card_error', code: 'card_declined', decline_code: 'insufficient_funds' },
            'insufficient_funds',
        ],
        [402, { type: 'card_error', code: 'expired_card' }, 'card_declined'],
        [400, { type: 'invalid_request_error', code: 'amount_too_small' }, 'amount_too_small'],
        [400, { type: 'invalid_request_error', code: 'resource_missing' }, 'payment_failed'],
    ])('maps %s %j to %s, with Stripe text kept out of the error', async (status, error, code) => {
        const { provider } = stub([
            { json: intent() },
            { status, json: stripeError({ ...error, message: 'SENTINEL-STRIPE-TEXT' }) },
        ]);

        const err = await provider.createPayment(input).catch((e: unknown) => e);

        expect(err).toBeInstanceOf(ProviderRejectedError);
        expect((err as ProviderRejectedError).failureCode).toBe(code);
        expect((err as Error).message).not.toContain('SENTINEL');
    });

    it('maps a too-small amount on the first call to amount_too_small', async () => {
        const { provider, seen } = stub([
            { status: 400, json: stripeError({ code: 'amount_too_small', message: 'SENTINEL' }) },
        ]);

        await expect(provider.createPayment(input)).rejects.toMatchObject({
            failureCode: 'amount_too_small',
        });
        expect(seen).toHaveLength(1);
    });

    it('maps 401 to provider_auth', async () => {
        const { provider } = stub([
            { status: 401, json: stripeError({ type: 'authentication_error' }) },
        ]);

        await expect(provider.createPayment(input)).rejects.toMatchObject({
            failureCode: 'provider_auth',
        });
    });

    it.each([[500], [503], [429], [409], [408]])(
        'treats HTTP %s as an unknown outcome',
        async (status) => {
            const { provider } = stub([
                { json: intent() },
                { status, json: stripeError({ message: 'SENTINEL' }) },
            ]);

            const err = await provider.createPayment(input).catch((e: unknown) => e);

            expect(err).toBeInstanceOf(ProviderUnavailableError);
            expect((err as Error).message).not.toContain('SENTINEL');
        },
    );

    it('treats a network failure as an unknown outcome and drops its text', async () => {
        const { provider } = stub([{ throws: true }]);

        const err = await provider.createPayment(input).catch((e: unknown) => e);

        expect(err).toBeInstanceOf(ProviderUnavailableError);
        expect((err as Error).message).not.toContain('SENTINEL');
    });
});

describe('Stripe payment status mapping', () => {
    it.each([
        ['succeeded', { status: 'succeeded', latest_charge: 'ch_1' }, 'succeeded', undefined],
        ['canceled', { status: 'canceled' }, 'failed', 'cancelled'],
        [
            'declined',
            {
                status: 'requires_payment_method',
                last_payment_error: { code: 'card_declined', decline_code: 'generic_decline' },
                latest_charge: 'ch_2',
            },
            'failed',
            'card_declined',
        ],
        ['processing', { status: 'processing', latest_charge: 'ch_3' }, 'processing', undefined],
        ['requires_action', { status: 'requires_action' }, 'processing', undefined],
        ['requires_confirmation', { status: 'requires_confirmation' }, 'processing', undefined],
        ['fresh', { status: 'requires_payment_method' }, 'processing', undefined],
    ])('%s', (_name, extra, status, failureCode) => {
        const mapped = toStripePayment(intent(extra));

        expect(mapped.status).toBe(status);
        expect(mapped.failureCode).toBe(failureCode);
        expect(mapped.currency).toBe('PHP');
        expect(mapped.amountCentavos).toBe(150_000);
    });

    it('flags only an intent that has no payment method and no charge as unattached', () => {
        expect(toStripePayment(intent({ status: 'requires_payment_method' })).unattached).toBe(
            true,
        );
        expect(
            toStripePayment(intent({ status: 'requires_payment_method', latest_charge: 'ch_1' }))
                .unattached,
        ).toBeUndefined();
        expect(toStripePayment(intent({ status: 'processing' })).unattached).toBeUndefined();
    });

    it('names an answer by id, status and charge, and reads an expanded charge', () => {
        expect(
            toStripePayment(intent({ status: 'succeeded', latest_charge: 'ch_1' })).eventId,
        ).toBe('pi_1:succeeded:ch_1');
        expect(
            toStripePayment(intent({ status: 'succeeded', latest_charge: { id: 'ch_9' } })).eventId,
        ).toBe('pi_1:succeeded:ch_9');
    });

    it('is an unknown outcome when the answer has no id or amount', () => {
        expect(() => toStripePayment({ status: 'succeeded' })).toThrow(ProviderUnavailableError);
    });

    it('retrieve and cancel read the intent by id', async () => {
        const { provider, seen } = stub([
            { json: intent({ status: 'succeeded' }) },
            { json: intent({ status: 'canceled' }) },
        ]);

        expect((await provider.retrieve('pi_1')).status).toBe('succeeded');
        expect((await provider.cancel('pi_1')).failureCode).toBe('cancelled');
        expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual([
            'GET https://api.stripe.com/v1/payment_intents/pi_1',
            'POST https://api.stripe.com/v1/payment_intents/pi_1/cancel',
        ]);
        expect(await provider.findByKey()).toBeNull();
    });
});

describe('Stripe refunds', () => {
    it('sends the payment intent, the centavos and the key, and maps the answer', async () => {
        const { provider, seen } = stub([
            { json: { id: 're_1', status: 'succeeded', amount: 150_000, currency: 'php' } },
        ]);

        const refund = await provider.refund({
            providerPaymentId: 'pi_1',
            amountCentavos: 150_000,
            idempotencyKey: 'refund-HHP-1',
        });

        expect(seen[0]?.url).toBe('https://api.stripe.com/v1/refunds');
        expect(seen[0]?.headers['Idempotency-Key']).toBe('pi_1:refund-HHP-1');
        expect(seen[0]?.form).toEqual({ payment_intent: 'pi_1', amount: '150000' });
        expect(refund).toEqual({ id: 're_1', status: 'succeeded', amountCentavos: 150_000 });
    });

    it('keeps the refund key unique per payment intent, and the same on a retry', async () => {
        const answer = { json: { id: 're_1', status: 'succeeded', amount: 100 } };
        const { provider, seen } = stub([answer, answer, answer]);
        const base = { amountCentavos: 100, idempotencyKey: 'refund-HHP-261207-0003-1' };

        await provider.refund({ ...base, providerPaymentId: 'pi_A' });
        await provider.refund({ ...base, providerPaymentId: 'pi_B' });
        await provider.refund({ ...base, providerPaymentId: 'pi_A' });

        const keys = seen.map((call) => call.headers['Idempotency-Key']);
        expect(keys[0]).toContain('pi_A');
        expect(keys[1]).toContain('pi_B');
        expect(keys[0]).not.toBe(keys[1]);
        expect(keys[2]).toBe(keys[0]);
    });

    it.each([
        ['succeeded', 'succeeded'],
        ['pending', 'pending'],
        ['requires_action', 'pending'],
        ['failed', 'failed'],
        ['canceled', 'failed'],
    ])('retrieveRefund maps %s to %s', async (stripeStatus, ours) => {
        const { provider, seen } = stub([
            { json: { id: 're_1', status: stripeStatus, amount: 150_000 } },
        ]);

        const refund = await provider.retrieveRefund('re_1');

        expect(refund.status).toBe(ours);
        expect(refund.failureCode).toBe(ours === 'failed' ? 'refund_failed' : undefined);
        expect(seen[0]?.url).toBe('https://api.stripe.com/v1/refunds/re_1');
    });

    it('refuses for good on a 4xx, keeps an unknown outcome on a 5xx, without Stripe text', async () => {
        const { provider } = stub([
            {
                status: 400,
                json: stripeError({ code: 'charge_already_refunded', message: 'SENTINEL' }),
            },
            { status: 503, json: {} },
        ]);
        const refundInput = { providerPaymentId: 'pi_1', amountCentavos: 100, idempotencyKey: 'k' };

        const refused = await provider.refund(refundInput).catch((e: unknown) => e);
        const unknown = await provider.refund(refundInput).catch((e: unknown) => e);

        expect(refused).toMatchObject({ failureCode: 'refund_refused' });
        expect((refused as Error).message).not.toContain('SENTINEL');
        expect(unknown).toBeInstanceOf(ProviderUnavailableError);
    });
});

describe('StripeProvider.capabilities', () => {
    it('offers only card after one authenticated read', async () => {
        const { provider, seen } = stub([{ json: { object: 'list', data: [] } }]);

        expect(await provider.capabilities()).toEqual(['card']);
        expect(seen[0]).toMatchObject({
            method: 'GET',
            url: 'https://api.stripe.com/v1/payment_intents?limit=1',
        });
    });

    it('is refused for a key Stripe does not accept', async () => {
        const { provider } = stub([
            { status: 401, json: stripeError({ type: 'authentication_error' }) },
        ]);

        await expect(provider.capabilities()).rejects.toBeInstanceOf(ProviderRejectedError);
    });
});
