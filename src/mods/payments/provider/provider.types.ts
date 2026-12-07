import type { PaymentMethod } from '../db/payment.types.js';

// What the payments service needs from a payment provider. Controllers know nothing of it. A
// provider is called only outside MongoDB transactions, and only after the attempt is saved.

export interface CreatePaymentInput {
    // The id of our payment attempt (`payments._id`), unique everywhere and the same on a retry of
    // the same attempt. Providers whose idempotency keys are shared by a whole account (Stripe)
    // build them from this, because `idempotencyKey` is only unique per user inside our database.
    attemptId: string;
    // Ours: the provider treats a repeat of the same key as the same attempt
    idempotencyKey: string;
    amountCentavos: number;
    currency: 'PHP';
    method: PaymentMethod;
    // Card only: a one-time token made in the browser by the provider's own script. Never stored.
    token?: string;
    // Our HHP reference, shown on the buyer's statement and in the provider dashboard
    reference: string;
    description: string;
    // Called with the provider's payment id as soon as it exists and BEFORE anything that can
    // charge the buyer. The caller saves the id there, so an answer lost after the charge (a
    // timeout on the last call) still leaves an id for reconcile to read. If it throws, the
    // provider stops before it charges.
    onIntent?: (providerPaymentId: string) => void | Promise<void>;
}

export type ProviderStatus = 'processing' | 'succeeded' | 'failed';

// What the provider says about one payment, in our terms. `eventId` names this answer (for the
// duplicate check). `failureCode` is one of our short codes, never provider text.
export interface ProviderPayment {
    id: string;
    status: ProviderStatus;
    amountCentavos: number;
    currency: string;
    eventId: string;
    failureCode?: string;
    // E-wallets: where the buyer approves the payment
    redirectUrl?: string;
    statementDescriptor?: string;
    // True when the provider holds a payment that was never attached to a payment method and has
    // no payment: nothing was charged, and the buyer can no longer pay it once it is cancelled
    unattached?: boolean;
}

export interface RefundInput {
    providerPaymentId: string;
    amountCentavos: number;
    idempotencyKey: string;
}

export interface ProviderRefund {
    id: string;
    status: 'pending' | 'succeeded' | 'failed';
    amountCentavos: number;
    // One of our short codes, never provider text
    failureCode?: string;
}

// The provider could not be reached or answered with an error. The outcome of the call is unknown
// (it may have been applied), so the payment stays `processing` until it is reconciled. The text
// never reaches the client or the log.
export class ProviderUnavailableError extends Error {
    constructor(message = 'The payment provider did not answer.') {
        super(message);
        this.name = 'ProviderUnavailableError';
    }
}

// The provider refused the request for good (bad token, unsupported method): nothing was charged.
export class ProviderRejectedError extends Error {
    constructor(
        public failureCode: string,
        message = 'The payment provider refused the payment.',
    ) {
        super(message);
        this.name = 'ProviderRejectedError';
    }
}

export interface PaymentProvider {
    // `paymongo` or `fake`
    readonly name: string;
    // True when the keys are test keys (always true: live keys never start the API)
    readonly testMode: boolean;
    // The ways to pay this account offers, from the provider's own configuration
    capabilities(): Promise<PaymentMethod[]>;
    createPayment(input: CreatePaymentInput): Promise<ProviderPayment>;
    retrieve(providerPaymentId: string): Promise<ProviderPayment>;
    // Looks an attempt up by our idempotency key; null when the provider has none or cannot search.
    // Providers that cannot search rely on `onIntent` having saved the id
    findByKey(idempotencyKey: string): Promise<ProviderPayment | null>;
    // Ends an attempt the buyer never finished; the answer says what the provider holds now
    cancel(providerPaymentId: string): Promise<ProviderPayment>;
    // The same key always names the same refund: a repeat of a send never refunds twice
    refund(input: RefundInput): Promise<ProviderRefund>;
    // What the provider says about a refund it accepted (EBS-65)
    retrieveRefund(providerRefundId: string): Promise<ProviderRefund>;
}
