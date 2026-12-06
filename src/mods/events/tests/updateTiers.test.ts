import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import {
    ADMIN_EVENTS_URLS,
    adminClient,
    createDraft,
    createPublished,
    eventOf,
    fullBody,
    stored,
    type EventBody,
} from './admin.helpers.js';

type Tier = Record<string, unknown>;
const tiersOf = (event: Record<string, unknown>): Tier[] => event.tiers as Tier[];
const oid = (id: string) => new mongoose.Types.ObjectId(id);

const ga = (overrides: EventBody = {}): EventBody => ({
    id: 'ga',
    name: 'General admission',
    type: 'ga',
    price: 1500,
    quantity: 100,
    ...overrides,
});
const vip = (overrides: EventBody = {}): EventBody => ({
    id: 'vip',
    name: 'VIP',
    type: 'vip',
    price: 5000,
    quantity: 20,
    ...overrides,
});

// A draft with a GA tier and a VIP tier, then stock set the way sales and holds would leave it
async function eventWithStock(stock: { sold: number; remaining: number }) {
    const admin = await adminClient();
    const draft = await createDraft(admin, fullBody({ tiers: [ga(), vip()] }));
    const id = String(draft.id);
    await mongoose.connection
        .collection('events')
        .updateOne(
            { _id: oid(id) },
            { $set: { 'tiers.0.sold': stock.sold, 'tiers.0.remaining': stock.remaining } },
        );
    const send = (body: EventBody) => admin.patch(ADMIN_EVENTS_URLS.byId(id)).send(body);
    return { admin, id, send };
}

describe('tiers on PATCH /admin/events/:id', () => {
    it('keeps ids, sets sortOrder from the array order, and gives a new tier an id', async () => {
        const { send } = await eventWithStock({ sold: 0, remaining: 100 });
        const res = await send({
            tiers: [vip(), ga(), { name: 'Late', type: 'ga', price: 900, quantity: 5 }],
        }).expect(200);
        const tiers = tiersOf(eventOf(res));
        expect(tiers.map((t) => t.id).slice(0, 2)).toEqual(['vip', 'ga']);
        expect(tiers.map((t) => t.sortOrder)).toEqual([1, 2, 3]);
        expect(String(tiers[2]?.id)).toMatch(/^t_[0-9a-f]{8}$/);
        // sending the same list again keeps the generated id
        const again = await send({
            tiers: tiers.map((t) => ({
                id: t.id,
                name: t.name,
                type: t.type,
                price: t.price,
                quantity: t.quantity,
            })),
        }).expect(200);
        expect(tiersOf(eventOf(again)).map((t) => t.id)).toEqual(tiers.map((t) => t.id));
    });

    it('refuses a duplicate tier id with 422 on that tier', async () => {
        const { send, id } = await eventWithStock({ sold: 0, remaining: 100 });
        const res = await send({ tiers: [ga(), ga({ name: 'Copy' })] }).expect(422);
        expect(res.body.errors['tiers.1.id']).toBe('Tier ids must be unique.');
        expect((await stored(id))?.tiers).toHaveLength(2);
    });

    it('refuses an empty tier list on a published event and keeps the stored tiers', async () => {
        const admin = await adminClient();
        const published = await createPublished(admin);
        const id = String(published.id);
        const before = (await stored(id))?.tiers;
        const res = await admin.patch(ADMIN_EVENTS_URLS.byId(id)).send({ tiers: [] }).expect(422);
        expect(res.body.errors.tiers).toBe('Add at least one ticket tier.');
        expect((await stored(id))?.tiers).toEqual(before);
        expect(before).toHaveLength(1);
    });

    it('allows an empty tier list on a draft', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin, fullBody({ tiers: [ga()] }));
        const res = await admin
            .patch(ADMIN_EVENTS_URLS.byId(String(draft.id)))
            .send({ tiers: [] })
            .expect(200);
        expect(tiersOf(eventOf(res))).toEqual([]);
    });

    it('keeps waitlist, boxes, maxParty and the sales window the editor did not send', async () => {
        const { send, id } = await eventWithStock({ sold: 0, remaining: 100 });
        const start = new Date(Date.now() + 86_400_000).toISOString();
        const end = new Date(Date.now() + 5 * 86_400_000).toISOString();
        await send({
            tiers: [
                ga({ waitlist: true, boxes: 6, maxParty: 4, salesStartAt: start, salesEndAt: end }),
                vip(),
            ],
        }).expect(200);
        await mongoose.connection
            .collection('events')
            .updateOne({ _id: oid(id) }, { $set: { 'tiers.0.booked': 2 } });

        const res = await send({ tiers: [ga({ name: 'Renamed' }), vip()] }).expect(200);
        expect(tiersOf(eventOf(res))[0]).toMatchObject({
            name: 'Renamed',
            waitlist: true,
            boxes: 6,
            maxParty: 4,
            booked: 2,
            salesStartAt: start,
            salesEndAt: end,
        });
        // null clears a window date
        const cleared = await send({ tiers: [ga({ salesEndAt: null }), vip()] }).expect(200);
        expect(tiersOf(eventOf(cleared))[0]).toMatchObject({
            salesStartAt: start,
            salesEndAt: null,
        });
    });

    it('does not change the tiers when the body has no tiers', async () => {
        const { send } = await eventWithStock({ sold: 10, remaining: 80 });
        const res = await send({ title: 'Only the title' }).expect(200);
        expect(tiersOf(eventOf(res))[0]).toMatchObject({ quantity: 100, sold: 10 });
    });

    describe('removing a tier', () => {
        it('removes a tier with nothing sold or held', async () => {
            const { send } = await eventWithStock({ sold: 0, remaining: 100 });
            const res = await send({ tiers: [ga()] }).expect(200);
            expect(tiersOf(eventOf(res)).map((t) => t.id)).toEqual(['ga']);
        });

        it('refuses a tier with tickets sold: 409 and the tier stays', async () => {
            const { send, id } = await eventWithStock({ sold: 5, remaining: 95 });
            const res = await send({ tiers: [vip()] }).expect(409);
            expect(res.body).toEqual({ message: 'A tier with tickets sold cannot be removed.' });
            expect((await stored(id))?.tiers.map((t: Tier) => t.id)).toEqual(['ga', 'vip']);
        });

        it('refuses a tier with tickets held: 409 and the tier stays', async () => {
            // 100 in all, none sold, 4 held by a buyer (remaining 96)
            const { send, id } = await eventWithStock({ sold: 0, remaining: 96 });
            const res = await send({ tiers: [vip()] }).expect(409);
            expect(res.body).toEqual({ message: 'A tier with tickets held cannot be removed.' });
            expect((await stored(id))?.tiers).toHaveLength(2);
        });

        it('refuses to remove every tier when one has sold tickets', async () => {
            const { send } = await eventWithStock({ sold: 1, remaining: 99 });
            await send({ tiers: [] }).expect(409);
        });
    });

    describe('quantity', () => {
        it('raising it raises remaining by the same amount', async () => {
            const { send, id } = await eventWithStock({ sold: 10, remaining: 80 });
            await send({ tiers: [ga({ quantity: 150 }), vip()] }).expect(200);
            expect((await stored(id))?.tiers[0]).toMatchObject({
                quantity: 150,
                sold: 10,
                remaining: 130,
            });
        });

        it('lowering it above what is committed lowers remaining by the same amount', async () => {
            // 10 sold, 10 held: committed 20
            const { send, id } = await eventWithStock({ sold: 10, remaining: 80 });
            await send({ tiers: [ga({ quantity: 50 }), vip()] }).expect(200);
            expect((await stored(id))?.tiers[0]).toMatchObject({
                quantity: 50,
                sold: 10,
                remaining: 30,
            });
        });

        it('below the tickets sold is 422 on that tier', async () => {
            const { send, id } = await eventWithStock({ sold: 10, remaining: 90 });
            const res = await send({ tiers: [ga({ quantity: 9 }), vip()] }).expect(422);
            expect(res.body.errors['tiers.0.quantity']).toBe(
                'Quantity cannot be below the tickets sold.',
            );
            expect((await stored(id))?.tiers[0]).toMatchObject({ quantity: 100, remaining: 90 });
        });

        it('equal to the tickets sold is allowed when nothing is held', async () => {
            const { send, id } = await eventWithStock({ sold: 10, remaining: 90 });
            await send({ tiers: [ga({ quantity: 10 }), vip()] }).expect(200);
            expect((await stored(id))?.tiers[0]).toMatchObject({ quantity: 10, remaining: 0 });
        });

        it('below sold plus held is 409 (tickets are held)', async () => {
            // 10 sold, 10 held: committed 20, so 15 is above sold but below committed
            const { send, id } = await eventWithStock({ sold: 10, remaining: 80 });
            const res = await send({ tiers: [ga({ quantity: 15 }), vip()] }).expect(409);
            expect(res.body).toEqual({
                message: 'Tickets are held for this tier; try a higher quantity.',
            });
            expect((await stored(id))?.tiers[0]).toMatchObject({ quantity: 100, remaining: 80 });
            await send({ tiers: [ga({ quantity: 20 }), vip()] }).expect(200);
        });

        it('a client-sent remaining or sold is ignored', async () => {
            const { send, id } = await eventWithStock({ sold: 10, remaining: 80 });
            await send({ tiers: [ga({ quantity: 120, remaining: 9999, sold: 0 }), vip()] }).expect(
                200,
            );
            expect((await stored(id))?.tiers[0]).toMatchObject({ sold: 10, remaining: 100 });
        });
    });

    it('a stock tier cannot become an enquiry tier while tickets are sold', async () => {
        const { send } = await eventWithStock({ sold: 3, remaining: 97 });
        await send({ tiers: [{ id: 'ga', name: 'GA', type: 'enquire' }, vip()] }).expect(409);
    });

    it('an enquiry tier has no price and no stock; its boxes are kept', async () => {
        const { send, id } = await eventWithStock({ sold: 0, remaining: 100 });
        await send({ tiers: [ga(), { name: 'Skybox', type: 'enquire', boxes: 6 }] }).expect(200);
        expect((await stored(id))?.tiers[1]).toMatchObject({
            type: 'enquire',
            priceCentavos: null,
            quantity: null,
            remaining: null,
            boxes: 6,
        });
    });
});
