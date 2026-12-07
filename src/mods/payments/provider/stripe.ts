import { isStripeTestKey } from '../../../core/config/utils/validators.js';
import type { PaymentMethod } from '../db/payment.types.js';
import {
    ProviderRejectedError,
    ProviderUnavailableError,
    type CreatePaymentInput,
    type PaymentProvider,
    type ProviderPayment,
    type ProviderRefund,
    type RefundInput,
} from './provider.types.js';
import {
    failureCodeOf,
    obj,
    str,
    toStripePayment,
    toStripeRefund,
    type JsonObject,
} from './stripe.map.js';

// Stripe adapter, TEST MODE only (keys `sk_test_`, `rk_test_`, `rkcs_test_`; a key with `_live_`
// is refused here and at start-up). Cards only, PHP. Payment intents with automatic payment
// methods and redirects off (this account refuses `payment_method_types`): the buyer's browser
// turns the card into a payment method id (`pm_...`) with Stripe.js and sends that id as `token`;
// no card number reaches this server. Idempotency keys are built from ids that are unique in the
// whole Stripe account (our attempt id, the pi_ id), never from keys that repeat across databases. Plain `fetch` with form-encoded bodies, no SDK. Every call
// has a timeout, the idempotency key goes in the `Idempotency-Key` header, and Stripe's error
// text is never kept: only our short codes leave this file.

const API = 'https://api.stripe.com';
const TIMEOUT_MS = 10_000;

export interface StripeConfig {
    secretKey: string;
    fetch?: typeof fetch;
}

type Form = Record<string, string | number>;

export class StripeProvider implements PaymentProvider {
    readonly name = 'stripe';
    readonly testMode = true;
    private readonly auth: string;
    private readonly doFetch: typeof fetch;

    constructor(config: StripeConfig) {
        if (!config.secretKey || !isStripeTestKey(config.secretKey)) {
            throw new Error(
                'Stripe is test mode only: the key must start with sk_test_, rk_test_ or rkcs_test_.',
            );
        }
        this.auth = ['Bearer', config.secretKey].join(' ');
        this.doFetch = config.fetch ?? fetch;
    }

    private async call(
        method: 'GET' | 'POST',
        path: string,
        form?: Form,
        idempotencyKey?: string,
    ): Promise<JsonObject> {
        let res: Response;
        try {
            res = await this.doFetch(`${API}${path}`, {
                method,
                headers: {
                    Authorization: this.auth,
                    Accept: 'application/json',
                    ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
                    ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
                },
                body: form
                    ? new URLSearchParams(
                          Object.entries(form).map(([k, v]): [string, string] => [k, String(v)]),
                      ).toString()
                    : undefined,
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
        // 408, 409 (key in use), 429 and 5xx may have been applied or may work later: unknown
        if (res.status >= 500 || [408, 409, 425, 429].includes(res.status)) {
            throw new ProviderUnavailableError();
        }
        throw new ProviderRejectedError(
            res.status === 401 ? 'provider_auth' : failureCodeOf(json.error),
        );
    }

    // One authenticated read proves the key; then the only way to pay is a card
    async capabilities(): Promise<PaymentMethod[]> {
        await this.call('GET', '/v1/payment_intents?limit=1');
        return ['card'];
    }

    async createPayment(input: CreatePaymentInput): Promise<ProviderPayment> {
        // Checked before any call: nothing is made at Stripe for a way to pay it does not offer
        if (input.method !== 'card') throw new ProviderRejectedError('method_unavailable');
        if (!input.token) throw new ProviderRejectedError('invalid_token');

        const intent = await this.call(
            'POST',
            '/v1/payment_intents',
            {
                amount: input.amountCentavos,
                currency: input.currency.toLowerCase(),
                description: input.description,
                'metadata[reference]': input.reference,
                'metadata[idempotency_key]': input.idempotencyKey,
                'automatic_payment_methods[enabled]': 'true',
                'automatic_payment_methods[allow_redirects]': 'never',
            },
            `${input.attemptId}:intent`,
        );
        const intentId = str(intent.id);
        if (!intentId) throw new ProviderUnavailableError();
        // Save the id before the call that charges (confirm). A timeout on confirm then leaves
        // an intent that reconcile reads, never a lost payment.
        await input.onIntent?.(intentId);

        const confirmed = await this.call(
            'POST',
            `/v1/payment_intents/${encodeURIComponent(intentId)}/confirm`,
            { payment_method: input.token },
            `${input.attemptId}:confirm`,
        );
        return toStripePayment(confirmed);
    }

    async retrieve(providerPaymentId: string): Promise<ProviderPayment> {
        return toStripePayment(
            await this.call('GET', `/v1/payment_intents/${encodeURIComponent(providerPaymentId)}`),
        );
    }

    // Stripe cannot list intents by our key, so there is nothing to find. It does not need to:
    // createPayment hands the intent id to `onIntent` before it confirms, so an attempt with no
    // id was never confirmed and nothing was charged.
    async findByKey(): Promise<ProviderPayment | null> {
        return null;
    }

    async cancel(providerPaymentId: string): Promise<ProviderPayment> {
        return toStripePayment(
            await this.call(
                'POST',
                `/v1/payment_intents/${encodeURIComponent(providerPaymentId)}/cancel`,
            ),
        );
    }

    async refund(input: RefundInput): Promise<ProviderRefund> {
        try {
            return toStripeRefund(
                await this.call(
                    'POST',
                    '/v1/refunds',
                    { payment_intent: input.providerPaymentId, amount: input.amountCentavos },
                    // Stripe keeps keys account-wide for 24 hours; our refund keys repeat across
                    // databases that share the account. The pi_ id is unique, and a retry of the
                    // same refund still sends the same key.
                    `${input.providerPaymentId}:${input.idempotencyKey}`,
                ),
            );
        } catch (err) {
            if (err instanceof ProviderRejectedError && err.failureCode !== 'provider_auth') {
                throw new ProviderRejectedError('refund_refused');
            }
            throw err;
        }
    }

    async retrieveRefund(providerRefundId: string): Promise<ProviderRefund> {
        return toStripeRefund(
            await this.call('GET', `/v1/refunds/${encodeURIComponent(providerRefundId)}`),
        );
    }
}
