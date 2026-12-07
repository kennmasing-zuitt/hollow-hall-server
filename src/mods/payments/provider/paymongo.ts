import type { PaymentMethod } from '../db/payment.types.js';
import {
    ProviderRejectedError,
    ProviderUnavailableError,
    type CreatePaymentInput,
    type PaymentProvider,
    type ProviderPayment,
    type ProviderRefund,
    type ProviderStatus,
    type RefundInput,
} from './provider.types.js';

// PayMongo adapter, TEST MODE only (sk_test_ keys; live keys stop the API at start-up and are
// refused again here). Payment intents for card, GCash and Maya; the card number never reaches
// this server: the browser turns it into a payment method id (`pm_...`) with PayMongo's own
// script and sends that id as `token`. Plain `fetch`, no SDK. Every call has a timeout, the
// idempotency key goes in the `Idempotency-Key` header, and PayMongo's error text is never kept:
// only our short codes leave this file.
// TODO(EBS-63): the request and answer shapes follow PayMongo's public API reference and are
// proven only against a local stub (paymongo.test.ts) until Kenneth adds a test key and
// `npm run payments:proof` runs.

const API = 'https://api.paymongo.com/v1';
const TIMEOUT_MS = 10_000;
const RETURN_PATH = '/bookings';

// Our method names -> PayMongo's
const PAYMONGO_TYPE: Record<PaymentMethod, string> = {
    card: 'card',
    gcash: 'gcash',
    maya: 'paymaya',
};
const OUR_METHOD: Record<string, PaymentMethod> = { card: 'card', gcash: 'gcash', paymaya: 'maya' };

export interface PayMongoConfig {
    secretKey: string;
    // Where the buyer returns after approving an e-wallet payment
    returnUrlBase: string;
    fetch?: typeof fetch;
}

interface JsonObject {
    [key: string]: unknown;
}
const obj = (value: unknown): JsonObject =>
    value && typeof value === 'object' ? (value as JsonObject) : {};
const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

// The short failure codes the client knows; anything else is `payment_failed`
export function failureCodeOf(error: unknown): string {
    const code = str(obj(error).code) ?? str(obj(error).sub_code) ?? '';
    if (/insufficient/.test(code)) return 'insufficient_funds';
    if (/declin|do_not_honor|fraud|card_expired|invalid_card/.test(code)) return 'card_declined';
    if (/cancel/.test(code)) return 'cancelled';
    return 'payment_failed';
}

function statusOf(attributes: JsonObject): { status: ProviderStatus; failureCode?: string } {
    const status = str(attributes.status);
    if (status === 'succeeded') return { status: 'succeeded' };
    if (status === 'cancelled') return { status: 'failed', failureCode: 'cancelled' };
    // After a failed attempt the intent goes back to awaiting_payment_method with the error
    const lastError = attributes.last_payment_error;
    if (status === 'awaiting_payment_method' && lastError) {
        return { status: 'failed', failureCode: failureCodeOf(lastError) };
    }
    return { status: 'processing' };
}

export class PayMongoProvider implements PaymentProvider {
    readonly name = 'paymongo';
    readonly testMode = true;
    private readonly auth: string;
    private readonly doFetch: typeof fetch;

    constructor(private readonly config: PayMongoConfig) {
        if (!config.secretKey.startsWith('sk_test_')) {
            throw new Error('PayMongo is test mode only: the secret key must start with sk_test_.');
        }
        this.auth = `Basic ${Buffer.from(`${config.secretKey}:`).toString('base64')}`;
        this.doFetch = config.fetch ?? fetch;
    }

    private async call(
        method: 'GET' | 'POST',
        path: string,
        body?: unknown,
        idempotencyKey?: string,
    ): Promise<JsonObject> {
        let res: Response;
        try {
            res = await this.doFetch(`${API}${path}`, {
                method,
                headers: {
                    Authorization: this.auth,
                    Accept: 'application/json',
                    ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
                    ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
                },
                body: body === undefined ? undefined : JSON.stringify(body),
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
        } catch {
            throw new ProviderUnavailableError();
        }
        let json: JsonObject = {};
        try {
            json = obj(await res.json());
        } catch {
            // an empty or broken answer: judged by the status alone
        }
        if (res.ok) return json;
        // 408, 409, 429 and 5xx may have been applied or may work later: unknown outcome
        if (res.status >= 500 || [408, 409, 425, 429].includes(res.status)) {
            throw new ProviderUnavailableError();
        }
        const first = obj((Array.isArray(json.errors) ? json.errors : [])[0]);
        throw new ProviderRejectedError(
            res.status === 401 ? 'provider_auth' : failureCodeOf(first),
        );
    }

    private toPayment(json: JsonObject): ProviderPayment {
        const data = obj(json.data);
        const attributes = obj(data.attributes);
        const id = str(data.id);
        const amount = attributes.amount;
        if (!id || typeof amount !== 'number') throw new ProviderUnavailableError();
        const { status, failureCode } = statusOf(attributes);
        const payments = Array.isArray(attributes.payments) ? attributes.payments : [];
        const unattached =
            str(attributes.status) === 'awaiting_payment_method' &&
            status === 'processing' &&
            payments.length === 0;
        const payment = obj(payments[0]);
        const redirectUrl = str(
            obj(attributes.next_action).redirect && obj(obj(attributes.next_action).redirect).url,
        );
        return {
            id,
            status,
            amountCentavos: amount,
            currency: str(attributes.currency) ?? '',
            // The status and the id of the newest payment name this answer
            eventId: `${id}:${str(attributes.status) ?? 'unknown'}:${str(payment.id) ?? ''}`,
            ...(failureCode ? { failureCode } : {}),
            ...(redirectUrl ? { redirectUrl } : {}),
            ...(unattached ? { unattached } : {}),
            ...(str(attributes.statement_descriptor)
                ? { statementDescriptor: str(attributes.statement_descriptor) }
                : {}),
        };
    }

    async capabilities(): Promise<PaymentMethod[]> {
        const json = await this.call('GET', '/merchants/capabilities/payment_methods');
        const list = Array.isArray(json) ? json : Array.isArray(json.data) ? json.data : [];
        const methods = new Set<PaymentMethod>();
        for (const item of list as unknown[]) {
            const name = str(item) ?? str(obj(item).name) ?? str(obj(item).id);
            const ours = name ? OUR_METHOD[name] : undefined;
            if (ours) methods.add(ours);
        }
        return [...methods];
    }

    async createPayment(input: CreatePaymentInput): Promise<ProviderPayment> {
        const type = PAYMONGO_TYPE[input.method];
        const intent = await this.call(
            'POST',
            '/payment_intents',
            {
                data: {
                    attributes: {
                        amount: input.amountCentavos,
                        currency: input.currency,
                        payment_method_allowed: [type],
                        capture_type: 'automatic',
                        description: input.description,
                        statement_descriptor: 'HOLLOW HALL',
                        metadata: { reference: input.reference },
                    },
                },
            },
            `${input.idempotencyKey}:intent`,
        );
        const intentData = obj(intent.data);
        const intentId = str(intentData.id);
        const clientKey = str(obj(intentData.attributes).client_key);
        if (!intentId || !clientKey) throw new ProviderUnavailableError();
        // Save the id before the first call that can charge (attach). A timeout on attach then
        // leaves an intent that reconcile reads, never a lost payment.
        await input.onIntent?.(intentId);

        // A card brings its payment method id; an e-wallet method is made here, from nothing
        let paymentMethod = input.token;
        if (input.method !== 'card') {
            const made = await this.call(
                'POST',
                '/payment_methods',
                { data: { attributes: { type } } },
                `${input.idempotencyKey}:method`,
            );
            paymentMethod = str(obj(made.data).id);
        }
        if (!paymentMethod) throw new ProviderRejectedError('invalid_token');

        const attached = await this.call(
            'POST',
            `/payment_intents/${encodeURIComponent(intentId)}/attach`,
            {
                data: {
                    attributes: {
                        payment_method: paymentMethod,
                        client_key: clientKey,
                        return_url: `${this.config.returnUrlBase.replace(/\/$/, '')}${RETURN_PATH}`,
                    },
                },
            },
            `${input.idempotencyKey}:attach`,
        );
        return this.toPayment(attached);
    }

    async retrieve(providerPaymentId: string): Promise<ProviderPayment> {
        return this.toPayment(
            await this.call('GET', `/payment_intents/${encodeURIComponent(providerPaymentId)}`),
        );
    }

    // PayMongo cannot list intents by our metadata, so there is nothing to find. It does not need
    // to: createPayment hands the intent id to `onIntent` before it attaches a payment method, so
    // an attempt with no id has never been attached and nothing was charged.
    async findByKey(): Promise<ProviderPayment | null> {
        return null;
    }

    async cancel(providerPaymentId: string): Promise<ProviderPayment> {
        return this.toPayment(
            await this.call(
                'POST',
                `/payment_intents/${encodeURIComponent(providerPaymentId)}/cancel`,
            ),
        );
    }

    async refund(input: RefundInput): Promise<ProviderRefund> {
        // The refund names the payment (`pay_...`) inside the intent, not the intent
        const intent = obj(
            (
                await this.call(
                    'GET',
                    `/payment_intents/${encodeURIComponent(input.providerPaymentId)}`,
                )
            ).data,
        );
        const payments = obj(intent.attributes).payments;
        const paymentId = str(obj(Array.isArray(payments) ? payments[0] : undefined).id);
        if (!paymentId) throw new ProviderRejectedError('refund_refused');
        const json = obj(
            (
                await this.call(
                    'POST',
                    '/refunds',
                    {
                        data: {
                            attributes: {
                                amount: input.amountCentavos,
                                payment_id: paymentId,
                                reason: 'others',
                                notes: 'Hollow Hall test refund',
                            },
                        },
                    },
                    input.idempotencyKey,
                )
            ).data,
        );
        return this.toRefund(json);
    }

    async retrieveRefund(providerRefundId: string): Promise<ProviderRefund> {
        const json = await this.call('GET', `/refunds/${encodeURIComponent(providerRefundId)}`);
        return this.toRefund(obj(json.data));
    }

    private toRefund(json: JsonObject): ProviderRefund {
        const attributes = obj(json.attributes);
        const status = str(attributes.status);
        return {
            id: str(json.id) ?? '',
            status:
                status === 'succeeded' ? 'succeeded' : status === 'failed' ? 'failed' : 'pending',
            amountCentavos: typeof attributes.amount === 'number' ? attributes.amount : 0,
        };
    }
}
