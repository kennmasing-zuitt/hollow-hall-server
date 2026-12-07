import { afterEach, describe, expect, it, vi } from 'vitest';
import { selectProvider, setPaymentProvider } from '../provider/selectProvider.js';

// selectProvider reads `env` and remembers the answer: each case sets the settings it needs and
// forgets the remembered provider
const fakeEnv = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('../../../core/config/env.js', () => ({
    env: new Proxy({}, { get: (_target, key) => fakeEnv.value[String(key)] }),
}));

function select(env: Record<string, unknown>) {
    fakeEnv.value = { CLIENT_URL: 'https://hh.test', FAKE_PAYMENT_METHODS: ['card'], ...env };
    setPaymentProvider(null);
    return selectProvider();
}

describe('selectProvider', () => {
    afterEach(() => setPaymentProvider(null));

    it('PAYMENT_PROVIDER=stripe with a test key gives the Stripe adapter', () => {
        const provider = select({
            PAYMENT_PROVIDER: 'stripe',
            STRIPE_SECRET_KEY: ['rkcs', 'test', 'SELECT0001'].join('_'),
        });

        expect(provider).toMatchObject({ name: 'stripe', testMode: true });
    });

    it('PAYMENT_PROVIDER=stripe without a key gives none (the payment routes answer 503)', () => {
        expect(select({ PAYMENT_PROVIDER: 'stripe', STRIPE_SECRET_KEY: '' })).toBeNull();
    });

    it('a PayMongo key does not make Stripe start, and a Stripe key does not make PayMongo start', () => {
        const paymongoKey = ['sk', 'test', 'PM0001'].join('_');
        const stripeKey = ['sk', 'test', 'ST0001'].join('_');

        expect(
            select({
                PAYMENT_PROVIDER: 'stripe',
                STRIPE_SECRET_KEY: '',
                PAYMONGO_SECRET_KEY: paymongoKey,
            }),
        ).toBeNull();
        expect(
            select({
                PAYMENT_PROVIDER: 'paymongo',
                PAYMONGO_SECRET_KEY: '',
                STRIPE_SECRET_KEY: stripeKey,
            }),
        ).toBeNull();
        expect(
            select({ PAYMENT_PROVIDER: 'paymongo', PAYMONGO_SECRET_KEY: paymongoKey }),
        ).toMatchObject({ name: 'paymongo' });
    });
});
