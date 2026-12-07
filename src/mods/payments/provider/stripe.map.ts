import type { ProviderPayment, ProviderRefund, ProviderStatus } from './provider.types.js';
import { ProviderUnavailableError } from './provider.types.js';

// Stripe's answers in our terms. Pure functions, no network. Stripe's own error text never leaves
// this module: only our short codes do.

export interface JsonObject {
    [key: string]: unknown;
}
export const obj = (value: unknown): JsonObject =>
    value && typeof value === 'object' ? (value as JsonObject) : {};
export const str = (value: unknown): string | undefined =>
    typeof value === 'string' ? value : undefined;

// The short failure codes the client knows; anything else is `payment_failed`. Reads Stripe's
// error object (`code`, `decline_code`).
export function failureCodeOf(error: unknown): string {
    const code = str(obj(error).code) ?? '';
    const decline = str(obj(error).decline_code) ?? '';
    if (code === 'amount_too_small') return 'amount_too_small';
    if (/insufficient/.test(code) || /insufficient/.test(decline)) return 'insufficient_funds';
    if (
        /declin|expired_card|incorrect_|invalid_(number|cvc|expiry)|fraud/.test(
            `${code} ${decline}`,
        )
    ) {
        return 'card_declined';
    }
    if (/cancel/.test(code)) return 'cancelled';
    return 'payment_failed';
}

function statusOf(intent: JsonObject): { status: ProviderStatus; failureCode?: string } {
    const status = str(intent.status);
    if (status === 'succeeded') return { status: 'succeeded' };
    if (status === 'canceled') return { status: 'failed', failureCode: 'cancelled' };
    // After a refused confirm the intent goes back to requires_payment_method with the error
    if (status === 'requires_payment_method' && intent.last_payment_error) {
        return { status: 'failed', failureCode: failureCodeOf(intent.last_payment_error) };
    }
    // processing, requires_action, requires_confirmation, requires_capture, or a fresh intent
    return { status: 'processing' };
}

// A charge id, whether Stripe sent the id or the expanded charge
const chargeId = (value: unknown): string | undefined => str(value) ?? str(obj(value).id);

export function toStripePayment(intent: JsonObject): ProviderPayment {
    const id = str(intent.id);
    const amount = intent.amount;
    if (!id || typeof amount !== 'number') throw new ProviderUnavailableError();
    const { status, failureCode } = statusOf(intent);
    const charge = chargeId(intent.latest_charge);
    // A payment that was never given a payment method: nothing was charged
    const unattached =
        str(intent.status) === 'requires_payment_method' && status === 'processing' && !charge;
    return {
        id,
        status,
        amountCentavos: amount,
        // Stripe says `php`; we say `PHP`
        currency: (str(intent.currency) ?? '').toUpperCase(),
        // The status and the newest charge name this answer
        eventId: `${id}:${str(intent.status) ?? 'unknown'}:${charge ?? ''}`,
        ...(failureCode ? { failureCode } : {}),
        ...(unattached ? { unattached } : {}),
    };
}

export function toStripeRefund(refund: JsonObject): ProviderRefund {
    const status = str(refund.status);
    const failed = status === 'failed' || status === 'canceled';
    return {
        id: str(refund.id) ?? '',
        status: status === 'succeeded' ? 'succeeded' : failed ? 'failed' : 'pending',
        amountCentavos: typeof refund.amount === 'number' ? refund.amount : 0,
        ...(failed ? { failureCode: 'refund_failed' } : {}),
    };
}
