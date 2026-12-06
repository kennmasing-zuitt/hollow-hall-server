import { describe, expect, it } from 'vitest';
import { buildTier } from '../../../tests/fixtures/index.js';
import { HOLDS_URLS } from '../rest/v1/paths.js';
import {
    createdHold,
    expectConserved,
    holdBuyer,
    holdCount,
    insertHoldEvent,
    postHold,
    remaining,
    single,
    storedHold,
} from './holdRoutes.helpers.js';

const statuses = (results: { status: number }[]): number[] =>
    results.map((r) => r.status).sort((a, b) => a - b);

describe('competing hold requests', () => {
    it('gives the last ticket to exactly one of 5 parallel POSTs; the rest are 409 and stock stays at 0', async () => {
        const event = await insertHoldEvent();
        const buyers = await Promise.all([1, 2, 3, 4, 5].map(() => holdBuyer()));

        const results = await Promise.all(
            buyers.map(({ client }) => postHold(client, single(event, 'last', 1))),
        );

        expect(statuses(results)).toEqual([201, 409, 409, 409, 409]);
        expect(await remaining(event._id, 'last')).toBe(0);
        expect(await holdCount()).toBe(1);
        await expectConserved(event._id);
    });

    it('never oversells a tier with 3 left under 10 parallel POSTs of 1 ticket', async () => {
        const event = await insertHoldEvent({ tiers: [buildTier({ quantity: 3 })] });
        const buyers = await Promise.all(Array.from({ length: 10 }, () => holdBuyer()));

        const results = await Promise.all(
            buyers.map(({ client }) => postHold(client, single(event, 'ga', 1))),
        );

        expect(results.filter((r) => r.status === 201)).toHaveLength(3);
        expect(results.filter((r) => r.status === 409)).toHaveLength(7);
        expect(await remaining(event._id, 'ga')).toBe(0);
        await expectConserved(event._id);
    });

    it('lets only one of 3 PUTs grow into the last ticket (never over-reserved)', async () => {
        const event = await insertHoldEvent({ tiers: [buildTier({ quantity: 4 })] });
        const buyers = await Promise.all([1, 2, 3].map(() => holdBuyer()));
        const holds = await Promise.all(
            buyers.map(({ client }) => createdHold(client, single(event, 'ga', 1))),
        );
        expect(await remaining(event._id, 'ga')).toBe(1);

        const results = await Promise.all(
            buyers.map(({ client }, i) =>
                client
                    .put(HOLDS_URLS.byId((holds[i] as { id: string }).id))
                    .send({ lines: [{ tierId: 'ga', qty: 2 }] }),
            ),
        );

        expect(results.filter((r) => r.status === 200)).toHaveLength(1);
        expect(
            results.filter((r) => r.status !== 200).every((r) => [409, 422].includes(r.status)),
        ).toBe(true);
        expect(await remaining(event._id, 'ga')).toBe(0);
        await expectConserved(event._id);
    });

    it('keeps stock = capacity - active holds when a PUT and a DELETE race on one hold (20 rounds)', async () => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();
        for (let round = 0; round < 20; round++) {
            const made = await createdHold(client, single(event, 'ga', 2));
            const [put, del] = await Promise.all([
                client.put(HOLDS_URLS.byId(made.id)).send({ lines: [{ tierId: 'vip', qty: 3 }] }),
                client.delete(HOLDS_URLS.byId(made.id)),
            ]);
            expect(del.status).toBe(204);
            expect([200, 410]).toContain(put.status);
            await expectConserved(event._id);
            // Whatever the order, the hold ended and gave everything back
            expect((await storedHold(made.id))?.status).toBe('released');
            expect(await remaining(event._id, 'ga')).toBe(100);
            expect(await remaining(event._id, 'vip')).toBe(50);
        }
    });

    it('returns stock once for 5 parallel DELETEs of one hold', async () => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();
        const keep = await createdHold(client, single(event, 'ga', 1));
        const made = await createdHold(client, single(event, 'ga', 3));
        expect(await remaining(event._id, 'ga')).toBe(96);

        const results = await Promise.all(
            Array.from({ length: 5 }, () => client.delete(HOLDS_URLS.byId(made.id))),
        );

        expect(statuses(results)).toEqual([204, 204, 204, 204, 204]);
        expect(await remaining(event._id, 'ga')).toBe(99);
        expect((await storedHold(keep.id))?.status).toBe('active');
        await expectConserved(event._id);
    });

    it('makes one hold and one reservation for 5 parallel POSTs with the same Idempotency-Key', async () => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();

        const results = await Promise.all(
            Array.from({ length: 5 }, () =>
                postHold(client, single(event, 'ga', 2), 'retry-key-1'),
            ),
        );

        expect(results.every((r) => r.status === 201 || r.status === 200)).toBe(true);
        expect(results.filter((r) => r.status === 201)).toHaveLength(1);
        const ids = new Set(results.map((r) => (r.body as { hold: { id: string } }).hold.id));
        expect(ids.size).toBe(1);
        expect(await holdCount()).toBe(1);
        expect(await remaining(event._id, 'ga')).toBe(98);
        await expectConserved(event._id);
    });

    it('answers a repeated key with 200 and the same hold; another user with the same key gets their own', async () => {
        const event = await insertHoldEvent();
        const one = await holdBuyer();
        const two = await holdBuyer();

        const first = await createdHold(one.client, single(event, 'ga', 1), 'same-key');
        const again = await postHold(one.client, single(event, 'ga', 1), 'same-key').expect(200);
        const other = await createdHold(two.client, single(event, 'ga', 1), 'same-key');

        expect((again.body as { hold: { id: string } }).hold.id).toBe(first.id);
        expect(other.id).not.toBe(first.id);
        expect(await remaining(event._id, 'ga')).toBe(98);
        await expectConserved(event._id);
    });
});
