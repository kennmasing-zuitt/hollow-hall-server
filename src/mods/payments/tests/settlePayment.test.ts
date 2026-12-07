import { describe, expect, it } from 'vitest';
import { paymentsService, waitForConfirmations } from '../service/index.js';
import { setPollInterval } from '../service/getPayment.js';
import type { ProviderPayment } from '../provider/provider.types.js';
import { tierCounts } from '../../holds/tests/holds.helpers.js';
import {
    CARD,
    bookingDocs,
    checkout,
    eventDoc,
    holdBuyer,
    holdDoc,
    oid,
    paymentDoc,
    paymentDocs,
    paymentOfBody,
    readPayment,
    startPay,
    startedPayment,
    usePaymentKit,
} from './payments.helpers.js';

const kit = usePaymentKit();

const observedFor = async (
    id: string,
    patch: Partial<ProviderPayment> = {},
): Promise<ProviderPayment> => {
    const row = await paymentDoc(id);
    return {
        id: String(row?.providerPaymentId),
        status: 'succeeded',
        amountCentavos: Number(row?.amountCentavos),
        currency: 'PHP',
        eventId: 'evt-1',
        ...patch,
    };
};

describe('GET /payments/:id: success', () => {
    it('settles from the provider and answers succeeded with the booking reference', async () => {
        const c = await checkout(2);
        const started = await startedPayment(c);

        const res = await readPayment(c.buyer.client, started.id).expect(200);

        const payment = paymentOfBody(res);
        expect(payment).toMatchObject({ id: started.id, status: 'succeeded', amount: 3000 });
        expect(payment.bookingRef).toMatch(/^HHB-\d{6}-\d{4,}$/);
        expect(payment.failureCode).toBeUndefined();
        expect(Object.keys(payment).sort()).toEqual([
            'amount',
            'bookingRef',
            'id',
            'method',
            'ref',
            'status',
        ]);
    });

    it('moves the hold to paid, the tickets to sold, and confirms one booking', async () => {
        const c = await checkout(2);
        const started = await startedPayment(c);
        const { bookingRef } = paymentOfBody(
            await readPayment(c.buyer.client, started.id).expect(200),
        );

        expect((await holdDoc(c.hold.id))?.status).toBe('paid');
        expect((await tierCounts(c.event._id)).ga).toMatchObject({ sold: 2, remaining: 98 });
        const [booking] = await bookingDocs();
        expect(await bookingDocs()).toHaveLength(1);
        expect(booking).toMatchObject({
            ref: bookingRef,
            status: 'confirmed',
            holdId: oid(c.hold.id),
            paymentId: oid(started.id),
            totalCentavos: 300_000,
            payment: { method: 'card', ref: started.ref },
        });
        expect(String(booking?.qrSecret)).toMatch(/^[2-9A-HJKMNP-TV-Z]{6}$/);
        expect(booking?.confirmedAt).toBeInstanceOf(Date);
        const row = await paymentDoc(started.id);
        expect(row).toMatchObject({ status: 'succeeded', bookingRef });
        expect(row?.verifiedAt).toBeInstanceOf(Date);
        expect(row?.providerEventIds).toHaveLength(1);
    });

    it('is 404 for another user, a missing payment and a malformed id', async () => {
        const c = await checkout();
        const started = await startedPayment(c);
        const other = await holdBuyer();

        await readPayment(other.client, started.id).expect(404);
        await readPayment(other.client, '65f0000000000000000000ff').expect(404);
        await readPayment(other.client, 'not-an-id').expect(404);
        expect(await bookingDocs()).toHaveLength(0);
    });

    it('is 401 without a session', async () => {
        const c = await checkout();
        const started = await startedPayment(c);
        c.buyer.client.cookie = undefined;

        await readPayment(c.buyer.client, started.id).expect(401);
    });
});

describe('GET /payments/:id: failure', () => {
    it.each([
        ['tok_test_declined_1', 'card_declined'],
        ['tok_test_nofunds_1', 'insufficient_funds'],
    ])(
        'a %s token ends failed with %s, no booking, and the hold stays active',
        async (token, code) => {
            const c = await checkout(2);
            const started = await startedPayment(c, { method: 'card', token });

            const payment = paymentOfBody(
                await readPayment(c.buyer.client, started.id).expect(200),
            );

            expect(payment).toMatchObject({ status: 'failed', failureCode: code });
            expect(payment.bookingRef).toBeUndefined();
            expect(await bookingDocs()).toHaveLength(0);
            expect((await holdDoc(c.hold.id))?.status).toBe('active');
            expect((await tierCounts(c.event._id)).ga).toMatchObject({ sold: 0, remaining: 98 });
            // the buyer can try again with another card
            await startPay(c.buyer.client, c.hold.id, CARD).expect(201);
        },
    );

    it('does not move on a body `simulate`: only the provider read settles', async () => {
        const c = await checkout();
        const res = await startPay(c.buyer.client, c.hold.id, {
            method: 'card',
            token: 'tok_test_pending_1',
            simulate: 'succeed',
        }).expect(201);
        const id = paymentOfBody(res).id;

        const payment = paymentOfBody(await readPayment(c.buyer.client, id).expect(200));

        expect(payment.status).toBe('processing');
        expect(await bookingDocs()).toHaveLength(0);
    });
});

describe('GET /payments/:id: polling and timeouts', () => {
    it('asks the provider at most once per 5 seconds per payment', async () => {
        const c = await checkout();
        const res = await startPay(c.buyer.client, c.hold.id, {
            method: 'card',
            token: 'tok_test_pending_1',
        }).expect(201);
        const id = paymentOfBody(res).id;
        setPollInterval(5_000);

        await readPayment(c.buyer.client, id).expect(200);
        await readPayment(c.buyer.client, id).expect(200);
        await readPayment(c.buyer.client, id).expect(200);

        expect(kit.fake.calls.filter((call) => call.op === 'retrieve')).toHaveLength(1);
    });

    it('leaves the payment processing when the provider times out, and settles on the next read', async () => {
        const c = await checkout();
        const started = await startedPayment(c);
        kit.fake.failNextCalls('retrieve');

        const first = paymentOfBody(await readPayment(c.buyer.client, started.id).expect(200));
        expect(first.status).toBe('processing');
        expect(await bookingDocs()).toHaveLength(0);

        const second = paymentOfBody(await readPayment(c.buyer.client, started.id).expect(200));
        expect(second.status).toBe('succeeded');
    });

    it('settles a waiting payment once the provider decides', async () => {
        const c = await checkout();
        const res = await startPay(c.buyer.client, c.hold.id, {
            method: 'card',
            token: 'tok_test_pending_1',
        }).expect(201);
        const id = paymentOfBody(res).id;
        expect(paymentOfBody(await readPayment(c.buyer.client, id)).status).toBe('processing');

        kit.fake.resolve(String((await paymentDoc(id))?.providerPaymentId), 'succeeded');

        expect(paymentOfBody(await readPayment(c.buyer.client, id)).status).toBe('succeeded');
    });
});

describe('settling: events and races', () => {
    it('the same provider event twice is one booking and one event id', async () => {
        const c = await checkout();
        const started = await startedPayment(c);
        const observed = await observedFor(started.id);

        const first = await paymentsService.settleFromProvider(started.id, observed);
        const again = await paymentsService.settleFromProvider(started.id, observed);

        expect([first.won, again.won]).toEqual([true, false]);
        expect(await bookingDocs()).toHaveLength(1);
        expect((await paymentDoc(started.id))?.providerEventIds).toEqual(['evt-1']);
    });

    it('a failed event after success is remembered but changes nothing', async () => {
        const c = await checkout();
        const started = await startedPayment(c);
        await paymentsService.settleFromProvider(started.id, await observedFor(started.id));

        const late = await paymentsService.settleFromProvider(
            started.id,
            await observedFor(started.id, {
                status: 'failed',
                failureCode: 'card_declined',
                eventId: 'evt-2',
            }),
        );

        expect(late.won).toBe(false);
        const row = await paymentDoc(started.id);
        expect(row?.status).toBe('succeeded');
        expect(row?.failureCode).toBeUndefined();
        expect(row?.providerEventIds).toEqual(['evt-1', 'evt-2']);
        expect(await bookingDocs()).toHaveLength(1);
    });

    it('a success after a failure does not revive the payment', async () => {
        const c = await checkout();
        const started = await startedPayment(c);
        await paymentsService.settleFromProvider(
            started.id,
            await observedFor(started.id, { status: 'failed', failureCode: 'card_declined' }),
        );

        const late = await paymentsService.settleFromProvider(
            started.id,
            await observedFor(started.id, { eventId: 'evt-9' }),
        );

        expect(late.won).toBe(false);
        expect((await paymentDoc(started.id))?.status).toBe('failed');
        expect(await bookingDocs()).toHaveLength(0);
    });

    it('five competing settles make one booking and sell the tickets once', async () => {
        const c = await checkout(2);
        const started = await startedPayment(c);
        const observed = await observedFor(started.id);

        const results = await Promise.all(
            Array.from({ length: 5 }, () =>
                paymentsService.settleFromProvider(started.id, observed),
            ),
        );

        expect(results.filter((r) => r.won)).toHaveLength(1);
        expect(await bookingDocs()).toHaveLength(1);
        expect((await tierCounts(c.event._id)).ga).toMatchObject({ sold: 2, remaining: 98 });
        expect(await paymentDocs()).toHaveLength(1);
        expect(await mailCount()).toBe(1);
    });

    it('five concurrent GETs make one booking', async () => {
        const c = await checkout(2);
        const started = await startedPayment(c);

        const responses = await Promise.all(
            Array.from({ length: 5 }, () => readPayment(c.buyer.client, started.id)),
        );

        expect(responses.every((r) => r.status === 200)).toBe(true);
        expect(await bookingDocs()).toHaveLength(1);
        expect((await eventDoc(c.event._id))?.tiers).toBeDefined();
    });
});

describe('settling: money that does not match (statechart rule 4)', () => {
    it('a provider amount that differs fails the payment, books nothing and records a refund intent', async () => {
        const c = await checkout(2);
        const started = await startedPayment(c);
        kit.fake.amountOverride = 100;

        const payment = paymentOfBody(await readPayment(c.buyer.client, started.id).expect(200));

        expect(payment.status).toBe('failed');
        expect(payment.failureCode).toBe('amount_mismatch');
        const bookings = await bookingDocs();
        expect(bookings).toHaveLength(1);
        expect(bookings[0]).toMatchObject({
            status: 'failed',
            refund: { status: 'pending', reason: 'late_payment', amountCentavos: 100 },
        });
        expect(bookings[0]?.qrSecret).toBeUndefined();
        expect(bookings[0]?.confirmationEmail).toBeUndefined();
        expect((await holdDoc(c.hold.id))?.status).toBe('active');
        expect((await tierCounts(c.event._id)).ga).toMatchObject({ sold: 0, remaining: 98 });
        expect(await mailCount()).toBe(0);
    });

    it('a currency that differs is the same', async () => {
        const c = await checkout(1);
        const started = await startedPayment(c);

        const result = await paymentsService.settleFromProvider(
            started.id,
            await observedFor(started.id, { currency: 'USD' }),
        );

        expect(result.payment.status).toBe('failed');
        expect(result.booking?.status).toBe('failed');
    });

    it('an answer about another provider payment is not about this attempt', async () => {
        const c = await checkout(1);
        const started = await startedPayment(c);

        const result = await paymentsService.settleFromProvider(
            started.id,
            await observedFor(started.id, { id: 'pay_other' }),
        );

        expect(result.won).toBe(false);
        expect((await paymentDoc(started.id))?.status).toBe('processing');
    });
});

const mailCount = async (): Promise<number> => {
    await waitForConfirmations();
    return kit.mailbox.messages.length;
};
