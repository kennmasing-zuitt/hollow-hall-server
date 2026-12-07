import { env } from './env.js';

export interface PaymentConfigInput {
    NODE_ENV: string;
    PAYMENT_PROVIDER: string;
}

// Start-up check (EBS-63). The fake provider charges nobody and accepts any `tok_test_*`, so
// production refuses it. Key prefixes are checked when the environment is read (env.ts). The
// message names the variable and never a value.
export function validatePaymentConfig(config: PaymentConfigInput = env): void {
    if (config.NODE_ENV === 'production' && config.PAYMENT_PROVIDER === 'fake') {
        throw new Error(
            'Unsafe payment configuration in production: PAYMENT_PROVIDER must not be fake.',
        );
    }
}
