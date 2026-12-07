import mongoose from 'mongoose';
import type request from 'supertest';
import { afterEach, beforeEach } from 'vitest';
import { setMailTransport, type MailMessage, type MailTransport } from '../../email/index.js';
import {
    createdHold,
    holdBuyer,
    insertHoldEvent,
    single,
    withLines,
    type HoldBody,
    type HoldBuyer,
} from '../../holds/tests/holdRoutes.helpers.js';
import { app, csrfAgent } from '../../auth/tests/auth.helpers.js';
import type { EventDoc } from '../../../tests/fixtures/index.js';
import type { SessionClient } from '../../../tests/sessionClient.js';
import { FakePaymentProvider } from '../provider/fakeProvider.js';
import { setPaymentProvider } from '../provider/selectProvider.js';
import { PAYMENTS_URLS } from '../rest/v1/paths.js';
import { setPollInterval } from '../service/getPayment.js';
import { clearMethodCache } from '../service/provider.js';
import { waitForConfirmations } from '../service/index.js';

export { PAYMENTS_URLS, createdHold, holdBuyer, insertHoldEvent, single, withLines };
export type { HoldBody, HoldBuyer };

export interface Mailbox {
    messages: MailMessage[];
    transport: MailTransport;
    // Refuse every message with this SMTP code (a 5xx is final)
    refuseWith?: number;
}

export function memoryMailbox(): Mailbox {
    const box: Mailbox = {
        messages: [],
        transport: {
            async send(message) {
                if (box.refuseWith) {
                    throw Object.assign(new Error('refused by test mailbox'), {
                        responseCode: box.refuseWith,
                    });
                }
                box.messages.push(message);
                return { messageId: `<test-${box.messages.length}@hh.test>` };
            },
        },
    };
    return box;
}

export interface PaymentKit {
    fake: FakePaymentProvider;
    mailbox: Mailbox;
}

// A fresh fake provider and mailbox per test; every confirmation e-mail has finished (or failed)
// before the test ends, so nothing outlives it.
export function usePaymentKit(): PaymentKit {
    const kit = {} as PaymentKit;
    beforeEach(() => {
        kit.fake = new FakePaymentProvider();
        kit.mailbox = memoryMailbox();
        setPaymentProvider(kit.fake);
        setMailTransport(kit.mailbox.transport);
        setPollInterval(0);
        clearMethodCache();
    });
    afterEach(async () => {
        await waitForConfirmations();
        setPaymentProvider(null);
        setMailTransport(null);
        setPollInterval(5_000);
        clearMethodCache();
    });
    return kit;
}

// Every confirmation e-mail started so far has finished
export const waitForMail = waitForConfirmations;

export const startPay = (
    client: SessionClient,
    holdId: string,
    body: unknown,
    key?: string,
): request.Test => {
    const test = client.post(PAYMENTS_URLS.start(holdId)).send(body as object);
    return key ? test.set('Idempotency-Key', key) : test;
};

export const readPayment = (client: SessionClient, id: string): request.Test =>
    client.get(PAYMENTS_URLS.byId(id));

export interface PaymentBody {
    id: string;
    method: string;
    status: string;
    amount: number;
    ref: string;
    failureCode?: string;
    bookingRef?: string;
    [key: string]: unknown;
}

export const paymentOfBody = (res: { body: unknown }): PaymentBody =>
    (res.body as { payment: PaymentBody }).payment;

// A browser with an anonymous session and a CSRF token (signed out)
export const anonClient = (): Promise<SessionClient> => csrfAgent(app);

export const CARD = { method: 'card', token: 'tok_test_ok_1' };

export interface Checkout {
    event: EventDoc;
    buyer: HoldBuyer;
    hold: HoldBody;
}

// An on-sale event, a signed-in buyer and an active hold of `qty` GA tickets made through the API
export async function checkout(qty = 2): Promise<Checkout> {
    const event = await insertHoldEvent();
    const buyer = await holdBuyer();
    const hold = await createdHold(buyer.client, single(event, 'ga', qty));
    return { event, buyer, hold };
}

// Starts a card payment for the hold and returns it (201)
export async function startedPayment(
    { buyer, hold }: Pick<Checkout, 'buyer' | 'hold'>,
    body: unknown = CARD,
): Promise<PaymentBody> {
    return paymentOfBody(await startPay(buyer.client, hold.id, body).expect(201));
}

export const oid = (id: string): mongoose.Types.ObjectId => new mongoose.Types.ObjectId(id);
export const paymentDoc = (id: string): Promise<Record<string, unknown> | null> =>
    mongoose.connection.collection('payments').findOne({ _id: oid(id) });
export const paymentDocs = (): Promise<Record<string, unknown>[]> =>
    mongoose.connection.collection('payments').find().toArray();
export const holdDoc = (id: string): Promise<Record<string, unknown> | null> =>
    mongoose.connection.collection('holds').findOne({ _id: oid(id) });
export const bookingDocs = (): Promise<Record<string, unknown>[]> =>
    mongoose.connection.collection('bookings').find().toArray();
export const eventDoc = (id: mongoose.Types.ObjectId): Promise<Record<string, unknown> | null> =>
    mongoose.connection.collection('events').findOne({ _id: id });

export const setHold = (id: string, set: Record<string, unknown>): Promise<unknown> =>
    mongoose.connection.collection('holds').updateOne({ _id: oid(id) }, { $set: set });

// The reconcile scan reads attempts that nobody touched for a while: tests ask for all of them
export const NOW_ALL = { staleAfterMs: 0, noRefGraceMs: 0 } as const;
