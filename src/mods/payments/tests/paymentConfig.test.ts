import { cleanEnv, str } from 'envalid';
import { describe, expect, it, vi } from 'vitest';
import { validatePaymentConfig } from '../../../core/config/payments.js';
import { stripeTestKey, testModeKey } from '../../../core/config/utils/validators.js';
import { namesOnlyReporter } from '../../../core/config/utils/reporter.js';
import { FakePaymentProvider } from '../provider/fakeProvider.js';

const read = (source: Record<string, string>) =>
    cleanEnv(
        source,
        {
            PAYMONGO_SECRET_KEY: testModeKey('sk_test_')({ default: '' }),
            PAYMONGO_PUBLIC_KEY: testModeKey('pk_test_')({ default: '' }),
            STRIPE_SECRET_KEY: stripeTestKey({ default: '' }),
            PAYMENT_PROVIDER: str({ choices: ['stripe', 'paymongo', 'fake'], default: 'paymongo' }),
        },
        {
            reporter: ({ errors }) => {
                if (Object.keys(errors).length > 0) {
                    throw new Error(`env: ${namesOf(errors)}`);
                }
            },
        },
    );
const namesOf = (errors: object): string => Object.keys(errors).join(',');

describe('PayMongo keys (test mode only)', () => {
    it('accepts no key, and test keys', () => {
        expect(read({}).PAYMONGO_SECRET_KEY).toBe('');
        expect(
            read({ PAYMONGO_SECRET_KEY: 'sk_test_abc', PAYMONGO_PUBLIC_KEY: 'pk_test_abc' }),
        ).toMatchObject({
            PAYMONGO_SECRET_KEY: 'sk_test_abc',
            PAYMONGO_PUBLIC_KEY: 'pk_test_abc',
        });
    });

    it('stops the API at start-up for a live key, naming the variable and never its value', () => {
        expect(() => read({ PAYMONGO_SECRET_KEY: 'sk_live_SECRETVALUE' })).toThrow(
            'env: PAYMONGO_SECRET_KEY',
        );
        expect(() => read({ PAYMONGO_PUBLIC_KEY: 'pk_live_SECRETVALUE' })).toThrow(
            'env: PAYMONGO_PUBLIC_KEY',
        );
        // the real reporter of the API prints names only, never values, then exits
        const written: string[] = [];
        const write = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
            written.push(String(chunk));
            return true;
        });
        const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
        let exitCalls: unknown[][] | undefined;
        try {
            cleanEnv(
                { PAYMONGO_SECRET_KEY: 'sk_live_SECRETVALUE' },
                { PAYMONGO_SECRET_KEY: testModeKey('sk_test_')({ default: '' }) },
                { reporter: namesOnlyReporter },
            );
            exitCalls = [...exit.mock.calls];
        } finally {
            write.mockRestore();
            exit.mockRestore();
        }
        expect(written.join('')).toContain('PAYMONGO_SECRET_KEY');
        expect(written.join('')).not.toContain('SECRETVALUE');
        expect(exitCalls).toEqual([[1]]);
    });
});

describe('Stripe key (test mode only)', () => {
    const key = (prefix: string) => [prefix, 'ENVKEY0001'].join('_');

    it('accepts no key and the three test prefixes, and PAYMENT_PROVIDER=stripe', () => {
        expect(read({}).STRIPE_SECRET_KEY).toBe('');
        for (const prefix of ['sk_test', 'rk_test', 'rkcs_test']) {
            expect(
                read({ PAYMENT_PROVIDER: 'stripe', STRIPE_SECRET_KEY: key(prefix) }),
            ).toMatchObject({ PAYMENT_PROVIDER: 'stripe', STRIPE_SECRET_KEY: key(prefix) });
        }
    });

    it('stops the API at start-up for a live key or any other key, naming the variable only', () => {
        for (const prefix of ['sk_live', 'rk_live', 'rkcs_live', 'pk_test', 'whsec']) {
            expect(() =>
                read({ PAYMENT_PROVIDER: 'stripe', STRIPE_SECRET_KEY: key(prefix) }),
            ).toThrow('env: STRIPE_SECRET_KEY');
        }
        expect(() => read({ STRIPE_SECRET_KEY: 'sk_test_x_live_y' })).toThrow(
            'env: STRIPE_SECRET_KEY',
        );
    });
});

describe('validatePaymentConfig', () => {
    it('refuses the fake provider in production', () => {
        expect(() =>
            validatePaymentConfig({ NODE_ENV: 'production', PAYMENT_PROVIDER: 'fake' }),
        ).toThrow('PAYMENT_PROVIDER must not be fake');
    });

    it.each([
        ['production', 'stripe'],
        ['production', 'paymongo'],
        ['development', 'fake'],
        ['test', 'fake'],
    ])('allows %s with %s', (NODE_ENV, PAYMENT_PROVIDER) => {
        expect(() => validatePaymentConfig({ NODE_ENV, PAYMENT_PROVIDER })).not.toThrow();
    });
});

describe('the fake provider', () => {
    it('is a test double: it offers what it was given and charges nobody', async () => {
        const fake = new FakePaymentProvider({ methods: ['card'] });

        expect(await fake.capabilities()).toEqual(['card']);
        expect(fake.testMode).toBe(true);
    });
});
