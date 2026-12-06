import { describe, expect, it } from 'vitest';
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
    withLines,
} from './holdRoutes.helpers.js';

const TOTAL_MESSAGE = 'Choose between 1 and 6 tickets.';

describe('order limits: 1 to 6 tickets in total, on create and update', () => {
    it.each([1, 6])('accepts a total of %i on create and on update', async (qty) => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();
        const hold = await createdHold(client, single(event, 'ga', qty));
        expect(hold.qty).toBe(qty);

        const other = qty === 1 ? 6 : 1;
        const res = await client
            .put(HOLDS_URLS.byId(hold.id))
            .send({ lines: [{ tierId: 'ga', qty: other }] })
            .expect(200);
        expect((res.body as { hold: { qty: number } }).hold.qty).toBe(other);
        expect(await remaining(event._id, 'ga')).toBe(100 - other);
        await expectConserved(event._id);
    });

    const rejected: [string, { tierId: string; qty: unknown }[]][] = [
        ['an empty list', []],
        ['all lines of 0', [{ tierId: 'ga', qty: 0 }, { tierId: 'vip', qty: 0 }]], // prettier-ignore
        ['7 tickets in one line', [{ tierId: 'ga', qty: 7 }]],
        ['4 GA + 3 VIP', [{ tierId: 'ga', qty: 4 }, { tierId: 'vip', qty: 3 }]], // prettier-ignore
        ['the same tier twice, 3 + 4', [{ tierId: 'ga', qty: 3 }, { tierId: 'ga', qty: 4 }]], // prettier-ignore
        ['a negative quantity', [{ tierId: 'ga', qty: -1 }]],
        ['a fraction', [{ tierId: 'ga', qty: 1.5 }]],
        ['a quantity as text', [{ tierId: 'ga', qty: '2' }]],
        ['a null quantity', [{ tierId: 'ga', qty: null }]],
        ['no quantity', [{ tierId: 'ga', qty: undefined }]],
    ];

    it.each(rejected)('answers 422 on create for %s and holds nothing', async (_name, lines) => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();

        const res = await postHold(client, withLines(event, lines)).expect(422);

        const body = res.body as { message: string; errors: Record<string, string> };
        expect(body.errors.qty ?? body.errors.lines).toBeTruthy();
        expect(await holdCount()).toBe(0);
        expect(await remaining(event._id, 'ga')).toBe(100);
        expect(await remaining(event._id, 'vip')).toBe(50);
    });

    it.each(rejected)('answers 422 on update for %s and changes nothing', async (_name, lines) => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();
        const hold = await createdHold(client, single(event, 'ga', 2));

        await client.put(HOLDS_URLS.byId(hold.id)).send({ lines }).expect(422);

        expect(await remaining(event._id, 'ga')).toBe(98);
        expect(await remaining(event._id, 'vip')).toBe(50);
        const read = await client.get(HOLDS_URLS.byId(hold.id)).expect(200);
        expect((read.body as { hold: { qty: number } }).hold.qty).toBe(2);
        await expectConserved(event._id);
    });

    it('uses the total message and errors.qty for a total outside 1 to 6', async () => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();
        const res = await postHold(client, single(event, 'ga', 7)).expect(422);
        expect(res.body).toEqual({ message: TOTAL_MESSAGE, errors: { qty: TOTAL_MESSAGE } });
    });

    it('answers 422 for a body with no tiers, a missing event id, and no body at all', async () => {
        const { client } = await holdBuyer();
        await postHold(client, { tierId: 'ga', qty: 1 }).expect(422);
        await postHold(client, {}).expect(422);
        await client.post(HOLDS_URLS.create).expect(422);
        expect(await holdCount()).toBe(0);
    });

    it('answers 422 for an empty or over-long Idempotency-Key and holds nothing', async () => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();
        await postHold(client, single(event, 'ga', 1), ' ').expect(422);
        await postHold(client, single(event, 'ga', 1), 'k'.repeat(101)).expect(422);
        expect(await holdCount()).toBe(0);
        expect(await remaining(event._id, 'ga')).toBe(100);
    });
});
