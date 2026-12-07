import { describe, expect, it } from 'vitest';
import { failureCodeOf, PayMongoProvider } from '../provider/paymongo.js';
import {
    ProviderRejectedError,
    ProviderUnavailableError,
    type CreatePaymentInput,
} from '../provider/provider.types.js';

const KEY = 'sk_test_unit_test_key_0001';

interface Seen {
    method: string;
    url: string;
    headers: Record<string, string>;
    body: unknown;
}

// A local stand-in for api.paymongo.com: answers from a script and records what was sent
function stub(answers: { status?: number; json?: unknown; throws?: boolean }[]) {
    const seen: Seen[] = [];
    const fetchStub = (async (url: string | URL | Request, init?: RequestInit) => {
        seen.push({
            method: String(init?.method),
            url: String(url),
            headers: init?.headers as Record<string, string>,
            body: init?.body ? JSON.parse(String(init.body)) : undefined,
        });
        const answer = answers.shift() ?? { status: 500 };
        if (answer.throws) throw new Error('ECONNRESET with SENTINEL-NETWORK-TEXT');
        return new Response(JSON.stringify(answer.json ?? {}), { status: answer.status ?? 200 });
    }) as typeof fetch;
    return {
        seen,
        provider: new PayMongoProvider({
            secretKey: KEY,
            returnUrlBase: 'https://hh.test/',
            fetch: fetchStub,
        }),
    };
}

const intent = (attributes: Record<string, unknown> = {}, id = 'pi_1') => ({
    data: {
        id,
        attributes: {
            amount: 150_000,
            currency: 'PHP',
            client_key: 'ck_1',
            status: 'awaiting_payment_method',
            ...attributes,
        },
    },
});

const input: CreatePaymentInput = {
    attemptId: 'attempt-1',
    idempotencyKey: 'idem-1',
    amountCentavos: 150_000,
    currency: 'PHP',
    method: 'card',
    token: 'pm_card_1',
    reference: 'HHP-261206-0001',
    description: 'Hollow Hall tickets',
};

describe('PayMongoProvider: test mode only', () => {
    it('refuses a live key', () => {
        expect(
            () =>
                new PayMongoProvider({
                    secretKey: 'sk_live_abc',
                    returnUrlBase: 'https://hh.test',
                }),
        ).toThrow(/test mode only/);
    });

    it('says it is in test mode', () => {
        expect(stub([]).provider).toMatchObject({ name: 'paymongo', testMode: true });
    });
});

describe('PayMongoProvider.createPayment', () => {
    it('creates an intent in centavos, attaches the card token and sends the keys and headers', async () => {
        const { provider, seen } = stub([
            { json: intent() },
            { json: intent({ status: 'processing' }) },
        ]);

        const created = await provider.createPayment(input);

        expect(created).toMatchObject({
            id: 'pi_1',
            status: 'processing',
            amountCentavos: 150_000,
            currency: 'PHP',
        });
        expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual([
            'POST https://api.paymongo.com/v1/payment_intents',
            'POST https://api.paymongo.com/v1/payment_intents/pi_1/attach',
        ]);
        expect(seen[0]?.headers.Authorization).toBe(
            `Basic ${Buffer.from(`${KEY}:`).toString('base64')}`,
        );
        expect(seen[0]?.headers['Idempotency-Key']).toBe('idem-1:intent');
        expect(seen[1]?.headers['Idempotency-Key']).toBe('idem-1:attach');
        expect(seen[0]?.body).toMatchObject({
            data: {
                attributes: { amount: 150_000, currency: 'PHP', payment_method_allowed: ['card'] },
            },
        });
        expect(seen[1]?.body).toMatchObject({
            data: {
                attributes: {
                    payment_method: 'pm_card_1',
                    client_key: 'ck_1',
                    return_url: 'https://hh.test/bookings',
                },
            },
        });
    });

    it('makes the payment method of an e-wallet and returns where the buyer approves it', async () => {
        const { provider, seen } = stub([
            { json: intent() },
            { json: { data: { id: 'pm_wallet' } } },
            {
                json: intent({
                    status: 'awaiting_next_action',
                    next_action: { redirect: { url: 'https://pm.test/approve' } },
                }),
            },
        ]);

        const created = await provider.createPayment({
            ...input,
            method: 'maya',
            token: undefined,
        });

        expect(created).toMatchObject({
            status: 'processing',
            redirectUrl: 'https://pm.test/approve',
        });
        expect(seen[1]?.url).toBe('https://api.paymongo.com/v1/payment_methods');
        expect(seen[1]?.body).toMatchObject({ data: { attributes: { type: 'paymaya' } } });
    });

    it('a card without a token is refused before anything is attached', async () => {
        const { provider } = stub([{ json: intent() }]);

        await expect(provider.createPayment({ ...input, token: undefined })).rejects.toBeInstanceOf(
            ProviderRejectedError,
        );
    });
});

describe('PayMongoProvider.createPayment: an attach that times out (EBS-63 review F1)', () => {
    it('hands the intent id to onIntent before attach, so a 503 on attach leaves an id to read', async () => {
        const { provider, seen } = stub([{ json: intent() }, { status: 503 }]);
        const saved: string[] = [];

        const error = await provider
            .createPayment({
                ...input,
                onIntent: (id) => {
                    saved.push(id);
                    // nothing has been attached yet when the id is saved
                    expect(seen).toHaveLength(1);
                },
            })
            .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(ProviderUnavailableError);
        expect(saved).toEqual(['pi_1']);
        expect(seen.map((s) => s.url)).toEqual([
            'https://api.paymongo.com/v1/payment_intents',
            'https://api.paymongo.com/v1/payment_intents/pi_1/attach',
        ]);
    });

    it('recovers: the saved intent is read, and shows what attach did', async () => {
        const { provider } = stub([
            { json: intent({ status: 'succeeded', payments: [{ id: 'pay_3' }] }) },
        ]);

        const read = await provider.retrieve('pi_1');

        expect(read).toMatchObject({ id: 'pi_1', status: 'succeeded' });
        expect(read.unattached).toBeUndefined();
    });

    it('an intent that was never attached is marked unattached; one with a payment is not', async () => {
        const never = await stub([{ json: intent() }]).provider.retrieve('pi_1');
        const paid = await stub([
            { json: intent({ status: 'awaiting_payment_method', payments: [{ id: 'pay_1' }] }) },
        ]).provider.retrieve('pi_1');

        expect(never.unattached).toBe(true);
        expect(paid.unattached).toBeUndefined();
    });

    it('the id is not saved when the intent was not made', async () => {
        const { provider } = stub([{ status: 503 }]);
        const saved: string[] = [];

        await provider
            .createPayment({ ...input, onIntent: (id) => void saved.push(id) })
            .catch(() => undefined);

        expect(saved).toEqual([]);
    });

    it('a failure to save the id stops the provider before attach', async () => {
        const { provider, seen } = stub([{ json: intent() }]);

        await expect(
            provider.createPayment({
                ...input,
                onIntent: () => {
                    throw new Error('db down');
                },
            }),
        ).rejects.toThrow('db down');
        expect(seen).toHaveLength(1);
    });
});

describe('PayMongoProvider.retrieve and cancel', () => {
    it.each([
        [{ status: 'succeeded' }, 'succeeded', undefined],
        [{ status: 'processing' }, 'processing', undefined],
        [{ status: 'awaiting_next_action' }, 'processing', undefined],
        [{ status: 'cancelled' }, 'failed', 'cancelled'],
        [
            { status: 'awaiting_payment_method', last_payment_error: { code: 'card_declined' } },
            'failed',
            'card_declined',
        ],
        [
            {
                status: 'awaiting_payment_method',
                last_payment_error: { code: 'insufficient_funds' },
            },
            'failed',
            'insufficient_funds',
        ],
        [{ status: 'awaiting_payment_method' }, 'processing', undefined],
    ])('maps %j to %s %s', async (attributes, status, failureCode) => {
        const { provider } = stub([{ json: intent(attributes) }]);

        const payment = await provider.retrieve('pi_1');

        expect(payment.status).toBe(status);
        expect(payment.failureCode).toBe(failureCode);
    });

    it('names an answer by the intent, its status and the newest payment', async () => {
        const { provider } = stub([
            { json: intent({ status: 'succeeded', payments: [{ id: 'pay_9' }] }) },
        ]);

        expect((await provider.retrieve('pi_1')).eventId).toBe('pi_1:succeeded:pay_9');
    });

    it('cancel posts to the cancel route and reports what the provider holds', async () => {
        const { provider, seen } = stub([{ json: intent({ status: 'cancelled' }) }]);

        const payment = await provider.cancel('pi_1');

        expect(seen[0]?.url).toBe('https://api.paymongo.com/v1/payment_intents/pi_1/cancel');
        expect(payment).toMatchObject({ status: 'failed', failureCode: 'cancelled' });
    });
});

describe('PayMongoProvider: errors never carry provider text', () => {
    it.each([500, 502, 429, 408, 409])('%s is an unknown outcome', async (status) => {
        const { provider } = stub([
            { status, json: { errors: [{ detail: 'SENTINEL-PROVIDER-TEXT' }] } },
        ]);

        const error = await provider.retrieve('pi_1').catch((e: unknown) => e);

        expect(error).toBeInstanceOf(ProviderUnavailableError);
        expect(JSON.stringify(error) + String((error as Error).message)).not.toContain('SENTINEL');
    });

    it('a network failure is an unknown outcome and its text is dropped', async () => {
        const { provider } = stub([{ throws: true }]);

        const error = await provider.retrieve('pi_1').catch((e: unknown) => e);

        expect(error).toBeInstanceOf(ProviderUnavailableError);
        expect((error as Error).message).not.toContain('SENTINEL');
    });

    it('a 4xx refusal is final, with our code only', async () => {
        const { provider } = stub([
            {
                status: 400,
                json: { errors: [{ code: 'card_declined', detail: 'SENTINEL-PROVIDER-TEXT' }] },
            },
        ]);

        const error = await provider.retrieve('pi_1').catch((e: unknown) => e);

        expect(error).toBeInstanceOf(ProviderRejectedError);
        expect((error as ProviderRejectedError).failureCode).toBe('card_declined');
        expect((error as Error).message).not.toContain('SENTINEL');
    });

    it('a bad key is provider_auth, an answer without an amount is unknown', async () => {
        const auth = await stub([{ status: 401 }])
            .provider.retrieve('pi_1')
            .catch((e: unknown) => e);
        expect((auth as ProviderRejectedError).failureCode).toBe('provider_auth');
        const broken = await stub([{ json: { data: { id: 'pi_1', attributes: {} } } }])
            .provider.retrieve('pi_1')
            .catch((e: unknown) => e);
        expect(broken).toBeInstanceOf(ProviderUnavailableError);
    });
});

describe('PayMongoProvider: capabilities and refund', () => {
    it('lists our methods from the provider answer, ignoring the ones we do not sell', async () => {
        const { provider } = stub([{ json: ['card', 'gcash', 'paymaya', 'grab_pay', 'dob'] }]);

        expect((await provider.capabilities()).sort()).toEqual(['card', 'gcash', 'maya']);
    });

    it('a test refund names the payment inside the intent and the amount in centavos', async () => {
        const { provider, seen } = stub([
            { json: intent({ status: 'succeeded', payments: [{ id: 'pay_5' }] }) },
            {
                json: {
                    data: { id: 're_1', attributes: { status: 'succeeded', amount: 100_000 } },
                },
            },
        ]);

        const refund = await provider.refund({
            providerPaymentId: 'pi_1',
            amountCentavos: 100_000,
            idempotencyKey: 'refund-1',
        });

        expect(refund).toEqual({ id: 're_1', status: 'succeeded', amountCentavos: 100_000 });
        expect(seen[1]?.url).toBe('https://api.paymongo.com/v1/refunds');
        expect(seen[1]?.body).toMatchObject({
            data: { attributes: { amount: 100_000, payment_id: 'pay_5' } },
        });
        expect(seen[1]?.headers['Idempotency-Key']).toBe('refund-1');
    });

    it('reads a refund back by its id and maps pending, succeeded and failed', async () => {
        const answer = (status: string): { json: unknown } => ({
            json: { data: { id: 're_9', attributes: { status, amount: 50_000 } } },
        });
        const { provider, seen } = stub([
            answer('pending'),
            answer('succeeded'),
            answer('failed'),
            answer('something_new'),
        ]);

        const statuses = [];
        for (let i = 0; i < 4; i += 1)
            statuses.push((await provider.retrieveRefund('re_9')).status);

        expect(statuses).toEqual(['pending', 'succeeded', 'failed', 'pending']);
        expect(seen[0]?.url).toBe('https://api.paymongo.com/v1/refunds/re_9');
        expect(seen[0]?.method).toBe('GET');
    });

    it('failureCodeOf maps provider codes to the short codes the client knows', () => {
        expect(failureCodeOf({ code: 'card_declined' })).toBe('card_declined');
        expect(failureCodeOf({ code: 'insufficient_funds' })).toBe('insufficient_funds');
        expect(failureCodeOf({ sub_code: 'processor_blocked' })).toBe('payment_failed');
        expect(failureCodeOf(undefined)).toBe('payment_failed');
    });
});
