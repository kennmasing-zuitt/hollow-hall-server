import { afterEach, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { buildTier, useFakeClock, type FakeClock } from '../../../tests/fixtures/index.js';
import { HOLDS_URLS } from '../rest/v1/paths.js';
import {
    createdHold,
    expectConserved,
    holdBuyer,
    holdOfBody,
    insertHoldEvent,
    remaining,
    single,
    storedHold,
} from './holdRoutes.helpers.js';

let clock: FakeClock | undefined;
afterEach(() => {
    clock?.restore();
    clock = undefined;
});

const lines = (...pairs: [string, number][]) => ({
    lines: pairs.map(([tierId, qty]) => ({ tierId, qty })),
});

describe('PUT /holds/:id', () => {
    it('moves stock by the difference: up, down and swapping a tier', async () => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();
        const made = await createdHold(client, single(event, 'ga', 2));
        const url = HOLDS_URLS.byId(made.id);

        await client
            .put(url)
            .send(lines(['ga', 4]))
            .expect(200);
        expect(await remaining(event._id, 'ga')).toBe(96);
        await expectConserved(event._id);

        await client
            .put(url)
            .send(lines(['ga', 1]))
            .expect(200);
        expect(await remaining(event._id, 'ga')).toBe(99);
        await expectConserved(event._id);

        const swapped = holdOfBody(
            await client
                .put(url)
                .send(lines(['vip', 2]))
                .expect(200),
        );
        expect(await remaining(event._id, 'ga')).toBe(100);
        expect(await remaining(event._id, 'vip')).toBe(48);
        expect(swapped).toMatchObject({
            qty: 2,
            total: 9000,
            tierId: 'vip',
            tier: { type: 'vip', vip: true },
            items: [{ tierId: 'vip', qty: 2, unitPrice: 4500 }],
        });
        await expectConserved(event._id);
    });

    it('keeps expiresAt and holdMinutes when a VIP ticket is added', async () => {
        clock = useFakeClock();
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();
        const made = await createdHold(client, single(event, 'ga', 1));
        expect(made.holdMinutes).toBe(20);

        clock.advance(5);
        const res = await client
            .put(HOLDS_URLS.byId(made.id))
            .send(lines(['ga', 1], ['vip', 1]))
            .expect(200);
        const hold = holdOfBody(res);
        expect(hold.expiresAt).toBe(made.expiresAt);
        expect(hold.holdMinutes).toBe(20);
        const stored = await storedHold(made.id);
        expect(stored?.holdMinutes).toBe(20);
        expect(stored?.expiresAt).toEqual(new Date(made.expiresAt));
        await expectConserved(event._id);
    });

    it('uses the price in the database, not one in the body', async () => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();
        const made = await createdHold(client, single(event, 'ga', 1));
        const res = await client
            .put(HOLDS_URLS.byId(made.id))
            .send({ lines: [{ tierId: 'ga', qty: 2, price: 1, unitPriceCentavos: 1 }] })
            .expect(200);
        expect(holdOfBody(res).total).toBe(3000);
    });

    it('answers 410 after the hold was released, and changes no stock', async () => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();
        const made = await createdHold(client, single(event, 'ga', 2));
        await client.delete(HOLDS_URLS.byId(made.id)).expect(204);

        const res = await client
            .put(HOLDS_URLS.byId(made.id))
            .send(lines(['ga', 3]))
            .expect(410);
        expect(res.body).toEqual({ message: 'This hold has ended.' });
        expect(await remaining(event._id, 'ga')).toBe(100);
        await expectConserved(event._id);
    });

    it('answers 410 after the deadline, and keeps the hold as it was', async () => {
        clock = useFakeClock();
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();
        const made = await createdHold(client, single(event, 'ga', 2));

        clock.advance(21);
        await client
            .put(HOLDS_URLS.byId(made.id))
            .send(lines(['ga', 3]))
            .expect(410);
        expect((await storedHold(made.id))?.qty).toBe(2);
        expect(await remaining(event._id, 'ga')).toBe(98);
    });

    it('answers 410 for a paid hold (statechart rule 3: it cannot lose its stock)', async () => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();
        const made = await createdHold(client, single(event, 'ga', 2));
        await mongoose.connection
            .collection('holds')
            .updateOne({ _id: new mongoose.Types.ObjectId(made.id) }, { $set: { status: 'paid' } });

        await client
            .put(HOLDS_URLS.byId(made.id))
            .send(lines(['ga', 1]))
            .expect(410);
        expect((await storedHold(made.id))?.qty).toBe(2);
        expect(await remaining(event._id, 'ga')).toBe(98);
    });

    it('answers 404 for another user and for a missing hold', async () => {
        const event = await insertHoldEvent();
        const owner = await holdBuyer();
        const other = await holdBuyer();
        const made = await createdHold(owner.client, single(event, 'ga', 2));

        await other.client
            .put(HOLDS_URLS.byId(made.id))
            .send(lines(['ga', 1]))
            .expect(404);
        await owner.client
            .put(HOLDS_URLS.byId('65f0000000000000000000ff'))
            .send(lines(['ga', 1]))
            .expect(404);
        await owner.client
            .put(HOLDS_URLS.byId('nope'))
            .send(lines(['ga', 1]))
            .expect(404);
        expect((await storedHold(made.id))?.qty).toBe(2);
        expect(await remaining(event._id, 'ga')).toBe(98);
    });

    it('answers 409 when an added tier is sold out or unknown, and changes nothing', async () => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();
        const other = await holdBuyer();
        const made = await createdHold(client, single(event, 'ga', 2));
        await createdHold(other.client, single(event, 'last', 1)); // takes the last ticket

        await client
            .put(HOLDS_URLS.byId(made.id))
            .send(lines(['ga', 2], ['last', 1]))
            .expect(409);
        await client
            .put(HOLDS_URLS.byId(made.id))
            .send(lines(['nope', 1]))
            .expect(409);
        expect(await remaining(event._id, 'ga')).toBe(98);
        expect(await remaining(event._id, 'last')).toBe(0);
        expect((await storedHold(made.id))?.qty).toBe(2);
        await expectConserved(event._id);
    });

    it('answers 422 for more than what is left, counting its own tickets as available', async () => {
        const event = await insertHoldEvent({ tiers: [buildTier({ quantity: 4 })] });
        const { client } = await holdBuyer();
        const made = await createdHold(client, single(event, 'ga', 2));
        const url = HOLDS_URLS.byId(made.id);

        // 2 left + 2 held = 4 is the most this hold can have
        const res = await client
            .put(url)
            .send(lines(['ga', 5]))
            .expect(422);
        expect(res.body).toEqual({
            message: 'Choose between 1 and 4 tickets.',
            errors: { qty: 'Choose between 1 and 4 tickets.' },
        });
        expect(await remaining(event._id, 'ga')).toBe(2);

        await client
            .put(url)
            .send(lines(['ga', 4]))
            .expect(200);
        expect(await remaining(event._id, 'ga')).toBe(0);
        // The tier is sold out now: asking for more is 409, keeping what it holds is fine
        await client
            .put(url)
            .send(lines(['ga', 5]))
            .expect(409);
        await client
            .put(url)
            .send(lines(['ga', 4]))
            .expect(200);
        await expectConserved(event._id);
    });
});
