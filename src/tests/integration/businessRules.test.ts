// EBS-69, acceptance 9: the settled business rules, driven through the whole API: 1-6 tickets in
// total across all lines (422 at 0 and 7, on create, update and again before payment), no zero-price
// tier, whole centavos in and out (never rounded), bookings and payments kept for good, and the
// enquiry reply with the delivery status the SMTP server gave. The rules also have per-module tests
// (holds/tests/orderLimits, events/tests/prices, bookings/tests/booking.model, enquiries/tests/reply*).
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { insertEnquiry } from '../fixtures/index.js';
import { signedInClient } from '../../mods/auth/tests/auth.helpers.js';
import { paidOrder, postCancel } from '../../mods/bookings/tests/cancel.helpers.js';
import { createSmtpTransport, setMailTransport } from '../../mods/email/index.js';
import { catcherConfig } from '../../mods/email/tests/fixtures.js';
import { startMailCatcher } from '../../mods/email/tests/mailCatcher.js';
import { insertSkyboxEvent } from '../../mods/enquiries/tests/enquiries.helpers.js';
import {
    ADMIN_EVENTS_URLS,
    adminClient,
    createDraft,
    eventOf,
    fullBody,
    stored,
} from '../../mods/events/tests/admin.helpers.js';
import {
    createdHold,
    holdBuyer,
    insertHoldEvent,
    postHold,
    single,
    withLines,
} from '../../mods/holds/tests/holdRoutes.helpers.js';
import {
    CARD,
    paymentDocs,
    setHold,
    startPay,
    usePaymentKit,
} from '../../mods/payments/tests/payments.helpers.js';
import { waitForRefundSends } from '../../mods/refunds/service/index.js';

usePaymentKit();
const HOLDS = '/api/v1/holds';

describe('1 to 6 tickets in total, across all lines', () => {
    const lines = (ga: number, vip: number) =>
        [
            ...(ga ? [{ tierId: 'ga', qty: ga }] : []),
            ...(vip ? [{ tierId: 'vip', qty: vip }] : []),
        ] as { tierId: string; qty: number }[];

    it.each([
        [0, 0, 422],
        [1, 0, 201],
        [6, 0, 201],
        [7, 0, 422],
        [3, 3, 201],
        [3, 4, 422],
        [0, 6, 201],
        [0, 7, 422],
    ])('POST /holds with GA %i + VIP %i is %i', async (ga, vip, status) => {
        const event = await insertHoldEvent();
        const buyer = await holdBuyer();
        const before = await mongoose.connection.collection('holds').countDocuments();

        const res = await postHold(buyer.client, withLines(event, lines(ga, vip)));

        expect(res.status).toBe(status);
        const after = await mongoose.connection.collection('holds').countDocuments();
        expect(after - before).toBe(status === 201 ? 1 : 0);
    });

    it.each([
        [0, 0, 422],
        [1, 0, 200],
        [6, 0, 200],
        [7, 0, 422],
        [3, 3, 200],
        [3, 4, 422],
    ])(
        'PUT /holds/:id to GA %i + VIP %i is %i, and a refusal changes nothing',
        async (ga, vip, status) => {
            const event = await insertHoldEvent();
            const buyer = await holdBuyer();
            const hold = await createdHold(buyer.client, single(event, 'ga', 2));

            const res = await buyer.client
                .put(`${HOLDS}/${hold.id}`)
                .send({ lines: lines(ga, vip) });

            expect(res.status).toBe(status);
            if (status === 422) {
                const kept = await mongoose.connection
                    .collection('holds')
                    .findOne({ _id: new mongoose.Types.ObjectId(hold.id) });
                expect(kept?.items).toEqual([expect.objectContaining({ tierId: 'ga', qty: 2 })]);
            }
        },
    );

    it('is checked again before payment: a hold pushed to 7 tickets in the database is 422 and starts no payment', async () => {
        const event = await insertHoldEvent();
        const buyer = await holdBuyer();
        const hold = await createdHold(buyer.client, single(event, 'ga', 2));
        await setHold(hold.id, {
            items: [
                {
                    tierId: 'ga',
                    name: 'General Admission',
                    qty: 7,
                    unitPriceCentavos: 150_000,
                    inclusions: [],
                },
            ],
            totalCentavos: 7 * 150_000,
        });

        const res = await startPay(buyer.client, hold.id, CARD);

        expect(res.status).toBe(422);
        expect(await paymentDocs()).toHaveLength(0);
    });
});

describe('no free events', () => {
    const gaTier = (price: unknown) => [
        { name: 'General admission', type: 'ga', price, quantity: 100 },
    ];

    it('refuses a tier price of 0 on a draft (PATCH 422 with errors) and saves nothing', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin);

        const res = await admin
            .patch(ADMIN_EVENTS_URLS.byId(String(draft.id)))
            .send({ tiers: gaTier(0) });

        expect(res.status).toBe(422);
        expect(res.body).toHaveProperty('errors');
        expect((await stored(String(draft.id)))?.tiers).toEqual([]);
    });

    it('refuses to publish an event that has a zero-price tier (a legacy row), and it stays a draft', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin, fullBody());
        const id = String(draft.id);
        await mongoose.connection
            .collection('events')
            .updateOne(
                { _id: new mongoose.Types.ObjectId(id) },
                { $set: { 'tiers.0.priceCentavos': 0 } },
            );

        const res = await admin.post(ADMIN_EVENTS_URLS.publish(id));

        expect(res.status).toBe(422);
        expect((await stored(id))?.status).toBe('draft');
    });
});

describe('pesos in, whole centavos stored, pesos out', () => {
    it('stores 1234.56 as 123456 centavos and returns 1234.56, on the admin and the public read', async () => {
        const admin = await adminClient();
        const draft = await createDraft(
            admin,
            fullBody({ tiers: [{ name: 'Seat', type: 'ga', price: 1234.56, quantity: 10 }] }),
        );
        const id = String(draft.id);

        expect((await stored(id))?.tiers[0].priceCentavos).toBe(123_456);
        const published = eventOf(await admin.post(ADMIN_EVENTS_URLS.publish(id)).expect(200));
        expect((published.tiers as { price: number }[])[0]?.price).toBe(1234.56);
        const publicRead = (await admin.get(`/api/v1/events/${id}`).expect(200)).body as {
            tiers: { price: number }[];
        };
        expect(publicRead.tiers[0]?.price).toBe(1234.56);
    });

    it('keeps 19.99 exact (19.99 x 100 is 1998.9999999999998 in floating point)', async () => {
        const admin = await adminClient();
        const draft = await createDraft(
            admin,
            fullBody({ tiers: [{ name: 'Seat', type: 'ga', price: 19.99, quantity: 10 }] }),
        );

        expect((await stored(String(draft.id)))?.tiers[0].priceCentavos).toBe(1999);
    });

    it.each([10.005, 1.005, 0.1 + 0.2, 99.999])(
        'refuses %s (a fraction of a centavo) with 422 and stores nothing',
        async (price) => {
            const admin = await adminClient();
            const draft = await createDraft(admin);

            const res = await admin
                .patch(ADMIN_EVENTS_URLS.byId(String(draft.id)))
                .send({ tiers: [{ name: 'Seat', type: 'ga', price, quantity: 10 }] });

            expect(res.status).toBe(422);
            expect((await stored(String(draft.id)))?.tiers).toEqual([]);
        },
    );

    it('charges the hold total in whole centavos: GA 2 + VIP 1 is 7500 pesos = 750000 centavos', async () => {
        const event = await insertHoldEvent();
        const buyer = await holdBuyer();

        const hold = await createdHold(
            buyer.client,
            withLines(event, [
                { tierId: 'ga', qty: 2 },
                { tierId: 'vip', qty: 1 },
            ]),
        );

        expect(hold.total).toBe(7500);
        const doc = await mongoose.connection
            .collection('holds')
            .findOne({ _id: new mongoose.Types.ObjectId(hold.id) });
        expect(doc?.totalCentavos).toBe(750_000);
        expect(Number.isInteger(doc?.totalCentavos)).toBe(true);
    });
});

describe('bookings and payments are kept for good', () => {
    it('has no TTL index on bookings or payments, and a TTL index only on the ended holds', async () => {
        for (const name of ['bookings', 'payments']) {
            const indexes = await mongoose.connection.collection(name).indexes();
            expect(
                indexes.filter((i) => i.expireAfterSeconds !== undefined),
                `${name} has a TTL index`,
            ).toEqual([]);
        }
        const holds = await mongoose.connection.collection('holds').indexes();
        const ttl = holds.filter((i) => i.expireAfterSeconds !== undefined);
        expect(ttl).toHaveLength(1);
        expect(ttl[0]?.key).toEqual({ endedAt: 1 });
        expect(ttl[0]?.expireAfterSeconds).toBe(30 * 24 * 60 * 60);
    });

    it('keeps the booking and the payment after the booking is cancelled and refunded', async () => {
        const order = await paidOrder();
        await postCancel(order.buyer.client, order.ref).expect(200);
        await waitForRefundSends();

        const booking = await mongoose.connection
            .collection('bookings')
            .findOne({ ref: order.ref });
        expect(booking).toMatchObject({ status: 'cancelled', refund: { status: 'refunded' } });
        const payments = await paymentDocs();
        expect(payments).toHaveLength(1);
        expect(payments[0]).toMatchObject({ status: 'succeeded', bookingRef: order.ref });
    });
});

describe('the enquiry reply keeps the delivery status the mail server gave', () => {
    async function answered(options: Parameters<typeof startMailCatcher>[0]) {
        const catcher = await startMailCatcher(options);
        setMailTransport(createSmtpTransport(catcherConfig(catcher.port)));
        try {
            const event = await insertSkyboxEvent();
            const { userId } = await holdBuyer();
            const doc = await insertEnquiry({
                eventId: event._id,
                userId: new mongoose.Types.ObjectId(userId),
                email: 'asker@example.com',
            });
            const admin = (await signedInClient({ admin: true, email: 'admin@example.com' }))
                .client;
            const res = await admin
                .post(`/api/v1/admin/enquiries/${doc.ref}/replies`)
                .send({ message: 'We can seat six.' });
            const detail = (await admin.get(`/api/v1/admin/enquiries/${doc.ref}`).expect(200)).body;
            const saved = await mongoose.connection
                .collection('enquiries')
                .findOne({ ref: doc.ref });
            return { res, detail, saved, catcher };
        } finally {
            setMailTransport(null);
            await catcher.stop();
        }
    }

    it('sent, with sentAt, when the server accepts: the enquiry becomes replied', async () => {
        const { res, saved, catcher } = await answered({});

        expect(res.status).toBe(201);
        expect(JSON.stringify(res.body)).toContain('"deliveryStatus":"sent"');
        expect(catcher.messages).toHaveLength(1);
        expect(saved?.status).toBe('replied');
        expect(saved?.replies[0]).toMatchObject({ deliveryStatus: 'sent' });
        expect(saved?.replies[0].sentAt).toBeInstanceOf(Date);
    });

    it('failed, with no sentAt, when the server refuses: the reply is saved and the enquiry stays new', async () => {
        const { res, saved, detail } = await answered({ rejectRecipientWith: '550 no such user' });

        expect(res.status).toBe(502);
        expect(saved?.status).toBe('new');
        expect(saved?.replies[0]).toMatchObject({ deliveryStatus: 'failed', sentAt: null });
        expect(JSON.stringify(detail)).toContain('"deliveryStatus":"failed"');
    });
});
