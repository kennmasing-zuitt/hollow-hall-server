import { env } from '../../../core/config/env.js';
import { PAYMENT_METHODS } from '../db/payment.model.js';
import type { PaymentMethod } from '../db/payment.types.js';
import { FakePaymentProvider } from './fakeProvider.js';
import { PayMongoProvider } from './paymongo.js';
import type { PaymentProvider } from './provider.types.js';
import { StripeProvider } from './stripe.js';

let override: PaymentProvider | null = null;
let current: PaymentProvider | null | undefined;

// The provider the environment chose (PAYMENT_PROVIDER). null when Stripe or PayMongo is chosen
// and no test secret key is set: the payment routes then answer 503 and nothing is charged.
export function selectProvider(): PaymentProvider | null {
    if (override) return override;
    if (current !== undefined) return current;
    if (env.PAYMENT_PROVIDER === 'fake') {
        const methods = env.FAKE_PAYMENT_METHODS.filter((m): m is PaymentMethod =>
            (PAYMENT_METHODS as readonly string[]).includes(m),
        );
        current = new FakePaymentProvider({ methods });
    } else if (env.PAYMENT_PROVIDER === 'stripe') {
        current = env.STRIPE_SECRET_KEY
            ? new StripeProvider({ secretKey: env.STRIPE_SECRET_KEY })
            : null;
    } else if (env.PAYMONGO_SECRET_KEY) {
        current = new PayMongoProvider({
            secretKey: env.PAYMONGO_SECRET_KEY,
            returnUrlBase: env.CLIENT_URL,
        });
    } else {
        current = null;
    }
    return current;
}

// For tests: pass a provider to use it, or null to go back to the one from the environment.
export function setPaymentProvider(provider: PaymentProvider | null): void {
    override = provider;
    current = undefined;
}
