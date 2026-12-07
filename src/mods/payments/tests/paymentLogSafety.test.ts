import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { setPaymentProvider } from '../provider/selectProvider.js';
import { StripeProvider } from '../provider/stripe.js';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../../tests/logCapture.js';
import {
    createdHold,
    holdBuyer,
    insertHoldEvent,
    single,
} from '../../holds/tests/holdRoutes.helpers.js';
import {
    PAYMENTS_URLS,
    bookingDocs,
    paymentOfBody,
    readPayment,
    startPay,
    usePaymentKit,
    waitForMail,
} from './payments.helpers.js';

const kit = usePaymentKit();

const FIRST = 'SentinelFirstEbs63';
const LAST = 'SentinelLastEbs63';
const EMAIL = 'sentinel-payer-ebs63@example.com';
const TOKEN = 'tok_test_ok_SENTINELTOKENebs63';
const DECLINED = 'tok_test_declined_SENTINELDECLINEDebs63';
const CARD_NUMBER = '4242424242424242';
const PROVIDER_TEXT = 'SENTINEL-PROVIDER-RESPONSE-ebs63';

// Release gate: a token, a card number, the purchaser's personal fields, the cookie, the CSRF
// token, the ticket code and a provider's own error text never reach the log, on success,
// failure, validation errors, a provider timeout and a refused e-mail.
describe('payment log output', () => {
    let logs: LogCapture;
    beforeEach(() => {
        logs = captureLogs();
    });
    afterEach(() => {
        logs.restore();
    });

    it('logs no secret or personal field on any payment route', async () => {
        const event = await insertHoldEvent();
        const buyer = await holdBuyer({ firstName: FIRST, lastName: LAST, email: EMAIL });
        const csrf = buyer.client.token as string;
        const cookie = buyer.client.cookie as string;
        const hold = await createdHold(buyer.client, single(event, 'ga', 2));

        await buyer.client.get(PAYMENTS_URLS.options(hold.id)).expect(200);
        await startPay(buyer.client, hold.id, {
            method: 'card',
            token: TOKEN,
            number: CARD_NUMBER,
        }).expect(422);
        await startPay(buyer.client, hold.id, { method: 'card', token: CARD_NUMBER }).expect(422);
        // a provider that fails with its own text: the attempt stays processing
        kit.fake.failNextCalls('createPayment', 1, new Error(PROVIDER_TEXT));
        await startPay(buyer.client, hold.id, { method: 'card', token: TOKEN }).expect(201);
        // another hold: a timeout on the first read, then success with a refused e-mail
        const paid = await createdHold(buyer.client, single(event, 'ga', 1));
        const first = await startPay(buyer.client, paid.id, {
            method: 'card',
            token: TOKEN,
        }).expect(201);
        kit.fake.failNextCalls('retrieve');
        await readPayment(buyer.client, paymentOfBody(first).id).expect(200);
        kit.mailbox.refuseWith = 554;
        await readPayment(buyer.client, paymentOfBody(first).id).expect(200);
        await waitForMail();
        // a declined card on a third hold
        const second = await createdHold(buyer.client, single(event, 'ga', 1));
        const declined = await startPay(buyer.client, second.id, {
            method: 'card',
            token: DECLINED,
        }).expect(201);
        await readPayment(buyer.client, paymentOfBody(declined).id).expect(200);
        buyer.client.token = 'wrong-token-SENTINEL-CSRF-ebs63';
        await startPay(buyer.client, second.id, { method: 'card', token: TOKEN }).expect(403);

        const [booking] = await mongoose.connection
            .collection('bookings')
            .find({}, { projection: { qrSecret: 1 } })
            .toArray();
        expect((await bookingDocs()).length).toBeGreaterThan(0);
        const text = logs.text();
        expect(text.length).toBeGreaterThan(0);
        expectNoSentinels(text, [
            FIRST,
            LAST,
            EMAIL,
            TOKEN,
            DECLINED,
            CARD_NUMBER,
            PROVIDER_TEXT,
            csrf,
            cookie,
            cookie.split('=')[1] as string,
            'wrong-token-SENTINEL-CSRF-ebs63',
            `HHB1:`,
            String(booking?.qrSecret),
        ]);
    });
});

const STRIPE_KEY = ['rkcs', 'test', 'SENTINELSTRIPEKEYebs63'].join('_');
const STRIPE_TEXT = 'SENTINEL-STRIPE-ERROR-TEXT-ebs63';
const STRIPE_CARD = 'pm_SENTINELSTRIPEMETHODebs63';

// The Stripe adapter keeps its key, the payment method id and Stripe's own error text out of the
// log, on a refused request, an unknown outcome and a failed read.
describe('payment log output with Stripe', () => {
    let logs: LogCapture;
    beforeEach(() => {
        logs = captureLogs();
    });
    afterEach(() => {
        logs.restore();
    });

    it('logs no key, payment method id or Stripe text', async () => {
        const answers: { status: number; json: unknown }[] = [
            // capabilities
            { status: 200, json: { data: [] } },
            // hold 1: intent made, confirm answers 503 with text
            { status: 200, json: { id: 'pi_log1', amount: 99_900, currency: 'php' } },
            { status: 503, json: { error: { message: STRIPE_TEXT } } },
            // hold 1 read: 500 with text
            { status: 500, json: { error: { message: STRIPE_TEXT } } },
            // hold 2: the first call is refused with text
            { status: 400, json: { error: { code: 'amount_too_small', message: STRIPE_TEXT } } },
        ];
        const fetchStub = (async () => {
            const answer = answers.shift() ?? { status: 500, json: {} };
            return new Response(JSON.stringify(answer.json), { status: answer.status });
        }) as typeof fetch;
        setPaymentProvider(new StripeProvider({ secretKey: STRIPE_KEY, fetch: fetchStub }));
        const event = await insertHoldEvent();
        const buyer = await holdBuyer();
        const body = { method: 'card', token: STRIPE_CARD };

        const first = await createdHold(buyer.client, single(event, 'ga', 1));
        const started = await startPay(buyer.client, first.id, body).expect(201);
        await readPayment(buyer.client, paymentOfBody(started).id).expect(200);
        const second = await createdHold(buyer.client, single(event, 'ga', 1));
        await startPay(buyer.client, second.id, body).expect(422);

        const text = logs.text();
        expect(text).toContain('Payment provider call did not complete');
        expectNoSentinels(text, [STRIPE_KEY, STRIPE_CARD, STRIPE_TEXT]);
    });
});
