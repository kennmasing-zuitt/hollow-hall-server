import type { PaymentMethod } from '../db/payment.types.js';
import { selectProvider } from '../provider/selectProvider.js';
import type { PaymentProvider } from '../provider/provider.types.js';
import { PaymentsUnavailableError } from './errors.js';

const CACHE_MS = 10 * 60_000;
const cache = new Map<string, { methods: PaymentMethod[]; until: number }>();

// The provider, or 503 when none is set up
export function requireProvider(): PaymentProvider {
    const provider = selectProvider();
    if (!provider) throw new PaymentsUnavailableError();
    return provider;
}

const LABELS: Record<string, string> = { paymongo: 'PayMongo', stripe: 'Stripe' };
export const providerLabel = (provider: PaymentProvider): string =>
    LABELS[provider.name] ?? 'Test payments';

// The ways to pay, from the provider's own configuration, cached for 10 minutes. A provider
// that does not answer is 503: no method is offered that has not been verified.
export async function availableMethods(
    provider: PaymentProvider,
    now: number = Date.now(),
): Promise<PaymentMethod[]> {
    const hit = cache.get(provider.name);
    if (hit && hit.until > now) return hit.methods;
    let methods: PaymentMethod[];
    try {
        methods = await provider.capabilities();
    } catch {
        throw new PaymentsUnavailableError();
    }
    cache.set(provider.name, { methods, until: now + CACHE_MS });
    return methods;
}

// For tests
export function clearMethodCache(): void {
    cache.clear();
}
