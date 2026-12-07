import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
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
