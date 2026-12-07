// `npm run payments:proof -- --out <file>`: one PayMongo TEST payment and one TEST refund, end to
// end (EBS-63, acceptance criteria 3 and 9). It refuses to run without PAYMONGO_SECRET_KEY and
// PAYMONGO_PUBLIC_KEY (sk_test_ / pk_test_): no key, no proof, nothing is faked. It never touches
// MongoDB. It prints and writes the result only: shortened provider ids, amounts, statuses. The
// test card number below is PayMongo's public test card; it is only ever sent to PayMongo's test
// API to get a payment method id, and never to our own API.
import { writeFile } from 'node:fs/promises';
import { env } from '../core/config/env.js';
import { PayMongoProvider } from '../mods/payments/provider/paymongo.js';
import { runPaymentProof } from '../mods/payments/service/paymentProof.js';

const TEST_CARD = '4343434343434345';

async function makeTestCardMethod(publicKey: string): Promise<string> {
    const res = await fetch('https://api.paymongo.com/v1/payment_methods', {
        method: 'POST',
        headers: {
            Authorization: `Basic ${Buffer.from(`${publicKey}:`).toString('base64')}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            data: {
                attributes: {
                    type: 'card',
                    details: { card_number: TEST_CARD, exp_month: 12, exp_year: 2030, cvc: '123' },
                    billing: { name: 'Hollow Hall Proof', email: 'proof@example.com' },
                },
            },
        }),
        signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json()) as { data?: { id?: string } };
    if (!res.ok || !json.data?.id)
        throw new Error(`PayMongo refused the test payment method (HTTP ${res.status}).`);
    return json.data.id;
}

async function main(): Promise<void> {
    if (!env.PAYMONGO_SECRET_KEY || !env.PAYMONGO_PUBLIC_KEY) {
        process.stderr.write(
            'No PayMongo test keys: set PAYMONGO_SECRET_KEY (sk_test_...) and PAYMONGO_PUBLIC_KEY (pk_test_...). Nothing was run.\n',
        );
        process.exit(2);
    }
    const provider = new PayMongoProvider({
        secretKey: env.PAYMONGO_SECRET_KEY,
        returnUrlBase: env.CLIENT_URL,
    });
    const result = await runPaymentProof(provider, {
        cardToken: await makeTestCardMethod(env.PAYMONGO_PUBLIC_KEY),
    });
    const text = `${JSON.stringify(result, null, 2)}\n`;
    const out = process.argv.indexOf('--out');
    if (out > 0 && process.argv[out + 1]) await writeFile(process.argv[out + 1] as string, text);
    process.stdout.write(text);
    process.exit(result.ok ? 0 : 1);
}

main().catch((err: unknown) => {
    // Only our own message: provider text never reaches the output
    process.stderr.write(`Proof failed: ${err instanceof Error ? err.message : 'unknown error'}\n`);
    process.exit(1);
});
