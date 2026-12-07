import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { HoldEndedError } from '../../holds/service/index.js';
import { paymentsService } from '../service/index.js';
import { FakePaymentProvider } from '../provider/fakeProvider.js';
import { setPaymentProvider } from '../provider/selectProvider.js';
import { captureLogs } from '../../../tests/logCapture.js';
import {
    CARD,
    anonClient,
    bookingDocs,
    checkout,
    createdHold,
    holdBuyer,
    holdDoc,
    insertHoldEvent,
    oid,
    paymentDoc,
    paymentDocs,
    paymentOfBody,
    setHold,
    single,
    startPay,
    startedPayment,
    usePaymentKit,
} from './payments.helpers.js';

const kit = usePaymentKit();

describe('POST /holds/:id/payments: success', () => {
    it('answers 201 { payment } in the client shape: pesos, processing, an HHP reference', async () => {
        const c = await checkout(2);

        const res = await startPay(c.buyer.client, c.hold.id, CARD).expect(201);

        expect(Object.keys(res.body as object)).toEqual(['payment']);
        const payment = paymentOfBody(res);
        expect(Object.keys(payment).sort()).toEqual(['amount', 'id', 'method', 'ref', 'status']);
        expect(payment).toMatchObject({ method: 'card', status: 'processing', amount: 3000 });
        expect(payment.ref).toMatch(/^HHP-\d{6}-\d{4,}$/);
    });

    it('saves the ERD fields from the hold snapshot, with the provider id, and never the token', async () => {
        const c = await checkout(2);
        const payment = await startedPayment(c);

        const row = await paymentDoc(payment.id);

        expect(row).toMatchObject({
            holdId: oid(c.hold.id),
            userId: oid(c.buyer.userId),
            method: 'card',
            status: 'processing',
            amountCentavos: 300_000,
            currency: 'PHP',
            ref: payment.ref,
            provider: 'fake',
            providerEventIds: [],
        });
        expect(typeof row?.providerPaymentId).toBe('string');
        expect(typeof row?.idempotencyKey).toBe('string');
        expect(row?.verifiedAt).toBeUndefined();
        expect(JSON.stringify(row)).not.toContain(CARD.token);
    });

    it('saves the attempt BEFORE it calls the provider, and sends centavos from the hold, not the body', async () => {
        const c = await checkout(3);
        const seen: { row: Record<string, unknown> | null; amount: number }[] = [];
        kit.fake.onCreate = async (input) => {
            const row = await mongoose.connection
                .collection('payments')
                .findOne({ ref: input.reference });
            seen.push({ row, amount: input.amountCentavos });
        };

        await startPay(c.buyer.client, c.hold.id, { ...CARD, amount: 1, total: 1 }).expect(422);
        await startPay(c.buyer.client, c.hold.id, CARD).expect(201);

        expect(seen).toHaveLength(1);
        expect(seen[0]?.row).toMatchObject({ status: 'processing', amountCentavos: 450_000 });
        expect(seen[0]?.amount).toBe(450_000);
    });

    it('does not hold a transaction open while the provider is called', async () => {
        const c = await checkout(1);
        // A write to the hold from outside the transaction succeeds only if no transaction of the
        // payment holds a lock on it at the time of the provider call
        let written = false;
        kit.fake.onCreate = async () => {
            await setHold(c.hold.id, { holdMinutes: 21 });
            written = true;
        };

        await startPay(c.buyer.client, c.hold.id, CARD).expect(201);

        expect(written).toBe(true);
        expect((await holdDoc(c.hold.id))?.holdMinutes).toBe(21);
    });

    it('starts an e-wallet payment and passes on where the buyer approves it', async () => {
        const c = await checkout(1);

        const res = await startPay(c.buyer.client, c.hold.id, { method: 'gcash' }).expect(201);

        expect(paymentOfBody(res).method).toBe('gcash');
        expect(res.body).toMatchObject({ nextAction: { type: 'redirect' } });
        expect(JSON.stringify(await paymentDocs())).not.toContain('fake-pay.invalid');
    });

    it('ignores `simulate` and `newsOptIn`: the attempt is processing and nothing is booked', async () => {
        const c = await checkout(2);

        const res = await startPay(c.buyer.client, c.hold.id, {
            ...CARD,
            newsOptIn: true,
            simulate: 'succeed',
        }).expect(201);

        expect(paymentOfBody(res).status).toBe('processing');
        expect(await bookingDocs()).toHaveLength(0);
        expect((await holdDoc(c.hold.id))?.status).toBe('active');
    });
});

describe('POST /holds/:id/payments: who and which hold', () => {
    it("is 404 for another user's hold, a missing hold and a malformed id", async () => {
        const c = await checkout();
        const other = await holdBuyer();

        await startPay(other.client, c.hold.id, CARD).expect(404);
        await startPay(other.client, '65f0000000000000000000ff', CARD).expect(404);
        await startPay(other.client, 'not-an-id', CARD).expect(404);
        expect(await paymentDocs()).toHaveLength(0);
    });

    it.each(['released', 'expired'])('is 410 for a %s hold', async (status) => {
        const c = await checkout();
        await setHold(c.hold.id, { status, endedAt: new Date() });

        const res = await startPay(c.buyer.client, c.hold.id, CARD).expect(410);

        expect(res.body).toEqual({ message: 'This hold has ended.' });
        expect(await paymentDocs()).toHaveLength(0);
    });

    it('is 410 for an overdue hold the timer has not ended yet', async () => {
        const c = await checkout();
        await setHold(c.hold.id, { expiresAt: new Date(Date.now() - 1000) });

        await startPay(c.buyer.client, c.hold.id, CARD).expect(410);
        expect(await paymentDocs()).toHaveLength(0);
    });

    it('is 409 for a hold that is already paid', async () => {
        const c = await checkout();
        await setHold(c.hold.id, { status: 'paid' });

        const res = await startPay(c.buyer.client, c.hold.id, CARD).expect(409);

        expect(res.body).toEqual({ message: 'These tickets are already paid for.' });
    });

    it('is 409 while an attempt is in flight, and two starts at once make one attempt', async () => {
        const c = await checkout();
        const [a, b] = await Promise.all([
            startPay(c.buyer.client, c.hold.id, CARD),
            startPay(c.buyer.client, c.hold.id, CARD),
        ]);

        expect([a.status, b.status].sort()).toEqual([201, 409]);
        expect(await paymentDocs()).toHaveLength(1);
        await startPay(c.buyer.client, c.hold.id, CARD).expect(409);
        expect(kit.fake.calls.filter((call) => call.op === 'createPayment')).toHaveLength(1);
    });

    it('is 401 without a session', async () => {
        const c = await checkout();
        const anon = await anonClient();

        await startPay(anon, c.hold.id, CARD).expect(401);
    });
});

describe('POST /holds/:id/payments: the order and the body', () => {
    it('is 422 for a way to pay the provider does not offer', async () => {
        setPaymentProvider(new FakePaymentProvider({ methods: ['card'] }));
        const c = await checkout();

        const res = await startPay(c.buyer.client, c.hold.id, { method: 'maya' }).expect(422);

        expect(res.body).toEqual({
            message: 'That way to pay is not available.',
            errors: { method: 'Invalid.' },
        });
        expect(await paymentDocs()).toHaveLength(0);
    });

    it('is 422 for a card without a token and for a token that is not one', async () => {
        const c = await checkout();

        const missing = await startPay(c.buyer.client, c.hold.id, { method: 'card' }).expect(422);
        expect(missing.body).toEqual({
            message: 'Card details are missing.',
            errors: { token: 'Required.' },
        });
        await startPay(c.buyer.client, c.hold.id, {
            method: 'card',
            token: '4242424242424242',
        }).expect(422);
        await startPay(c.buyer.client, c.hold.id, {
            method: 'card',
            token: 'tok_ bad token',
        }).expect(422);
        expect(await paymentDocs()).toHaveLength(0);
    });

    it('is 422 for card fields: they never come to this server and are never echoed', async () => {
        const c = await checkout();

        const res = await startPay(c.buyer.client, c.hold.id, {
            method: 'card',
            token: 'tok_test_ok_1',
            number: '4242424242424242',
            cvc: '123',
        }).expect(422);

        const body = res.body as { errors: Record<string, string> };
        expect(Object.keys(body.errors).sort()).toEqual(['cvc', 'number']);
        expect(JSON.stringify(res.body)).not.toContain('4242');
        expect(kit.fake.calls.filter((call) => call.op === 'createPayment')).toHaveLength(0);
    });

    it('is 422 for an unknown method, no body and a blank Idempotency-Key', async () => {
        const c = await checkout();

        await startPay(c.buyer.client, c.hold.id, { method: 'cash' }).expect(422);
        await startPay(c.buyer.client, c.hold.id, undefined).expect(422);
        await startPay(c.buyer.client, c.hold.id, CARD, ' ').expect(422);
        await startPay(c.buyer.client, c.hold.id, CARD, 'k'.repeat(101)).expect(422);
        expect(await paymentDocs()).toHaveLength(0);
    });

    it('is 422 for a hold of 7 tickets or a tampered total: 1 to 6 is checked again before payment', async () => {
        const seven = await checkout(2);
        await setHold(seven.hold.id, { qty: 7 });
        const tampered = await checkout(2);
        await setHold(tampered.hold.id, { totalCentavos: 1 });

        const a = await startPay(seven.buyer.client, seven.hold.id, CARD).expect(422);
        const b = await startPay(tampered.buyer.client, tampered.hold.id, CARD).expect(422);

        expect((a.body as { errors: object }).errors).toHaveProperty('qty');
        expect((b.body as { errors: object }).errors).toHaveProperty('qty');
        expect(await paymentDocs()).toHaveLength(0);
        expect(kit.fake.calls.filter((call) => call.op === 'createPayment')).toHaveLength(0);
    });
});

describe('POST /holds/:id/payments: the deadline (statechart rule 6)', () => {
    it('starts at expiresAt minus 1 ms and is 410 at expiresAt', async () => {
        const c = await checkout();
        const expiresAt = new Date(String(c.hold.expiresAt));
        const input = { method: 'card' as const, token: 'tok_test_ok_1' };

        await expect(
            paymentsService.startPayment(
                c.buyer.userId,
                c.hold.id,
                input,
                undefined,
                new Date(expiresAt.getTime()),
            ),
        ).rejects.toBeInstanceOf(HoldEndedError);
        expect(await paymentDocs()).toHaveLength(0);

        const started = await paymentsService.startPayment(
            c.buyer.userId,
            c.hold.id,
            input,
            undefined,
            new Date(expiresAt.getTime() - 1),
        );
        expect(started.payment.status).toBe('processing');
    });
});

describe('POST /holds/:id/payments: the provider', () => {
    it('keeps the attempt processing when the provider does not answer, and the hold stays held', async () => {
        const c = await checkout();
        kit.fake.failNextCalls('createPayment');

        const res = await startPay(c.buyer.client, c.hold.id, CARD).expect(201);

        const payment = paymentOfBody(res);
        expect(payment.status).toBe('processing');
        expect((await paymentDoc(payment.id))?.providerPaymentId).toBeUndefined();
        expect((await holdDoc(c.hold.id))?.status).toBe('active');
        // one attempt in flight: another start is refused until it is reconciled
        await startPay(c.buyer.client, c.hold.id, CARD).expect(409);
    });

    it('fails the attempt when the provider refuses the request, and the buyer can try again', async () => {
        const c = await checkout();
        kit.fake.rejectNext('invalid_token');

        const res = await startPay(c.buyer.client, c.hold.id, CARD).expect(201);

        expect(paymentOfBody(res)).toMatchObject({
            status: 'failed',
            failureCode: 'invalid_token',
        });
        await startPay(c.buyer.client, c.hold.id, CARD).expect(201);
        expect(await paymentDocs()).toHaveLength(2);
    });

    it('is 422 for a total below the smallest amount the provider accepts, and the buyer can try again', async () => {
        const c = await checkout();
        kit.fake.rejectNext('amount_too_small');

        const res = await startPay(c.buyer.client, c.hold.id, CARD).expect(422);

        expect((res.body as { errors: Record<string, string> }).errors.amount).toMatch(/smallest/);
        const [attempt] = await paymentDocs();
        expect(attempt).toMatchObject({ status: 'failed', failureCode: 'amount_too_small' });
        // no attempt is in flight: the hold is not leased and a new start is allowed
        expect((await holdDoc(c.hold.id))?.status).toBe('active');
        await startPay(c.buyer.client, c.hold.id, CARD).expect(201);
        expect(await paymentDocs()).toHaveLength(2);
    });

    it.each([
        [
            'the attempt is no longer processing',
            { status: 'failed', failureCode: 'payment_failed' },
        ],
        ['the attempt already has a provider id', { providerPaymentId: 'pay_other_1' }],
    ])(
        'stops the provider before it charges when the id save matches nothing: %s',
        async (_name, change) => {
            const c = await checkout();
            const logs = captureLogs();
            let confirmed = 0;
            class Confirming extends FakePaymentProvider {
                override async createPayment(
                    ...args: Parameters<FakePaymentProvider['createPayment']>
                ): ReturnType<FakePaymentProvider['createPayment']> {
                    const made = await super.createPayment(...args);
                    confirmed += 1;
                    return made;
                }
            }
            const provider = new Confirming();
            // The attempt changes after it was saved and before the provider's id is saved
            provider.onCreate = async () => {
                const [row] = await paymentDocs();
                await mongoose.connection
                    .collection('payments')
                    .updateOne({ _id: row?._id as mongoose.Types.ObjectId }, { $set: change });
            };
            setPaymentProvider(provider);

            try {
                const res = await startPay(c.buyer.client, c.hold.id, CARD).expect(201);

                // the provider stopped at the id save: it never reached the charging step
                expect(confirmed).toBe(0);
                const [row] = await paymentDocs();
                expect(paymentOfBody(res).id).toBe(String(row?._id));
                expect(row?.providerPaymentId).toBe(
                    'providerPaymentId' in change ? change.providerPaymentId : undefined,
                );
                expect(logs.text()).toContain('Payment provider call did not complete');
                expect(logs.text()).not.toContain('pay_fake_');
            } finally {
                logs.restore();
            }
        },
    );
});

describe('POST /holds/:id/payments: Idempotency-Key', () => {
    it('answers the same payment with 200 for the same key, and makes no second attempt', async () => {
        const c = await checkout();
        const first = paymentOfBody(
            await startPay(c.buyer.client, c.hold.id, CARD, 'key-1').expect(201),
        );

        const again = paymentOfBody(
            await startPay(c.buyer.client, c.hold.id, CARD, 'key-1').expect(200),
        );

        expect(again.id).toBe(first.id);
        expect(await paymentDocs()).toHaveLength(1);
        expect(kit.fake.calls.filter((call) => call.op === 'createPayment')).toHaveLength(1);
    });

    it('is 409 when the key was used for another hold', async () => {
        const event = await insertHoldEvent();
        const buyer = await holdBuyer();
        const one = await createdHold(buyer.client, single(event, 'ga', 1));
        const two = await createdHold(buyer.client, single(event, 'ga', 1));
        await startPay(buyer.client, one.id, CARD, 'key-x').expect(201);

        await startPay(buyer.client, two.id, CARD, 'key-x').expect(409);
    });

    it("does not find another user's key", async () => {
        const c = await checkout();
        await startPay(c.buyer.client, c.hold.id, CARD, 'shared-key').expect(201);
        const event = await insertHoldEvent();
        const other = await holdBuyer();
        const hold = await createdHold(other.client, single(event, 'ga', 1));

        await startPay(other.client, hold.id, CARD, 'shared-key').expect(201);
    });
});

describe('payment start and the hold', () => {
    it('keeps a hold with a payment in flight: DELETE and a change leave it as it is', async () => {
        const c = await checkout();
        await startedPayment(c);

        await c.buyer.client.delete(`/api/v1/holds/${c.hold.id}`).expect(204);
        expect((await holdDoc(c.hold.id))?.status).toBe('active');
        const change = await c.buyer.client
            .put(`/api/v1/holds/${c.hold.id}`)
            .send({ lines: [{ tierId: 'ga', qty: 3 }] })
            .expect(409);
        expect(change.body).toEqual({ message: 'A payment for this hold is in progress.' });
    });
});
