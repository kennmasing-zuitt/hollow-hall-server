import { randomUUID } from 'node:crypto';

import type { PaymentMethod } from '../db/payment.types.js';
import type { PaymentProvider } from '../provider/provider.types.js';

export interface ProofResult {
    provider: string;
    testMode: boolean;
    // The ways to pay the account offers, and which of the three we need are missing
    methods: PaymentMethod[];
    missingMethods: PaymentMethod[];
    payment: {
        amountCentavos: number;
        currency: string;
        status: string;
        // Provider ids are shortened: enough to find the payment in the dashboard, not a secret
        id: string;
    };
    amountMatches: boolean;
    currencyMatches: boolean;
    refund: { status: string; amountCentavos: number; id: string };
    ok: boolean;
}

export interface ProofOptions {
    // A test card payment method id (`pm_...`) made with PayMongo's test card
    cardToken: string;
    amountCentavos?: number;
    // The ways to pay the proof needs (PayMongo: gcash, maya, card). Stripe: card only.
    needed?: PaymentMethod[];
    // How long to wait for the payment to succeed, and how often to ask
    waitMs?: number;
    pollMs?: number;
    sleep?: (ms: number) => Promise<void>;
}

const short = (id: string): string => (id.length > 12 ? `${id.slice(0, 8)}...${id.slice(-4)}` : id);

// AC3 and AC9 of EBS-63, as a function so it can be tested with the fake provider: one test card
// payment from start to success, then one test refund, and a comparison of what the provider says
// with what we asked for. Test mode only (PayMongoProvider refuses any other key).
export async function runPaymentProof(
    provider: PaymentProvider,
    options: ProofOptions,
): Promise<ProofResult> {
    const { cardToken, amountCentavos = 2_000, waitMs = 60_000, pollMs = 2_000 } = options;
    const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    if (!provider.testMode) throw new Error('The proof runs in test mode only.');

    const methods = await provider.capabilities();
    const needed = options.needed ?? ['gcash', 'maya', 'card'];
    const missingMethods = needed.filter((method) => !methods.includes(method));

    const key = `proof-${Date.now()}`;
    const created = await provider.createPayment({
        attemptId: randomUUID(),
        idempotencyKey: key,
        amountCentavos,
        currency: 'PHP',
        method: 'card',
        token: cardToken,
        reference: `PROOF-${Date.now()}`,
        description: 'Hollow Hall payment proof (test mode)',
    });

    let observed = await provider.retrieve(created.id);
    for (let waited = 0; observed.status === 'processing' && waited < waitMs; waited += pollMs) {
        await sleep(pollMs);
        observed = await provider.retrieve(created.id);
    }
    if (observed.status !== 'succeeded') {
        throw new Error(`The test payment ended as ${observed.status}, not succeeded.`);
    }

    const refund = await provider.refund({
        providerPaymentId: created.id,
        amountCentavos,
        idempotencyKey: `${key}:refund`,
    });
    const amountMatches = observed.amountCentavos === amountCentavos;
    const currencyMatches = observed.currency === 'PHP';
    return {
        provider: provider.name,
        testMode: provider.testMode,
        methods,
        missingMethods,
        payment: {
            amountCentavos: observed.amountCentavos,
            currency: observed.currency,
            status: observed.status,
            id: short(created.id),
        },
        amountMatches,
        currencyMatches,
        refund: {
            status: refund.status,
            amountCentavos: refund.amountCentavos,
            id: short(refund.id),
        },
        ok:
            amountMatches &&
            currencyMatches &&
            missingMethods.length === 0 &&
            refund.status !== 'failed' &&
            refund.amountCentavos === amountCentavos,
    };
}
