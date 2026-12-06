import { afterEach, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { useFakeClock, type FakeClock } from '../../../tests/fixtures/index.js';
import { HOLDS_URLS } from '../rest/v1/paths.js';
import {
    createdHold,
    expectConserved,
    holdBuyer,
    insertHoldEvent,
    remaining,
    single,
    storedHold,
    withLines,
} from './holdRoutes.helpers.js';

let clock: FakeClock | undefined;
afterEach(() => {
    clock?.restore();
    clock = undefined;
});

describe('DELETE /holds/:id', () => {
    it('answers 204, ends the hold as released and returns every ticket once', async () => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();
        const made = await createdHold(
            client,
            withLines(event, [
                { tierId: 'ga', qty: 2 },
                { tierId: 'vip', qty: 1 },
            ]),
        );
        expect(await remaining(event._id, 'ga')).toBe(98);

        const res = await client.delete(HOLDS_URLS.byId(made.id)).expect(204);
        expect(res.text).toBe('');

        const stored = await storedHold(made.id);
        expect(stored).toMatchObject({ status: 'released' });
        expect(stored?.endedAt).toBeInstanceOf(Date);
        expect(await remaining(event._id, 'ga')).toBe(100);
        expect(await remaining(event._id, 'vip')).toBe(50);
        await expectConserved(event._id);
    });

    it('answers 204 again on a second DELETE and does not return stock twice', async () => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();
        const made = await createdHold(client, single(event, 'ga', 2));
        await client.delete(HOLDS_URLS.byId(made.id)).expect(204);
        const endedAt = (await storedHold(made.id))?.endedAt;

        await client.delete(HOLDS_URLS.byId(made.id)).expect(204);

        expect(await remaining(event._id, 'ga')).toBe(100);
        expect((await storedHold(made.id))?.endedAt).toEqual(endedAt);
        await expectConserved(event._id);
    });

    it('ends an overdue hold as expired (request-time expiry) and returns the stock once', async () => {
        clock = useFakeClock();
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();
        const made = await createdHold(client, single(event, 'ga', 3));

        clock.advance(21);
        await client.delete(HOLDS_URLS.byId(made.id)).expect(204);
        await client.delete(HOLDS_URLS.byId(made.id)).expect(204);

        expect(await storedHold(made.id)).toMatchObject({ status: 'expired' });
        expect(await remaining(event._id, 'ga')).toBe(100);
        await expectConserved(event._id);
    });

    it('answers 204 for a paid hold and changes nothing (rule 3)', async () => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();
        const made = await createdHold(client, single(event, 'ga', 2));
        await mongoose.connection
            .collection('holds')
            .updateOne({ _id: new mongoose.Types.ObjectId(made.id) }, { $set: { status: 'paid' } });

        await client.delete(HOLDS_URLS.byId(made.id)).expect(204);

        const stored = await storedHold(made.id);
        expect(stored).toMatchObject({ status: 'paid' });
        expect(stored?.endedAt).toBeUndefined();
        expect(await remaining(event._id, 'ga')).toBe(98);
    });

    it('answers 404 for another user (their hold stays) and for a missing or bad id', async () => {
        const event = await insertHoldEvent();
        const owner = await holdBuyer();
        const other = await holdBuyer();
        const made = await createdHold(owner.client, single(event, 'ga', 2));

        await other.client.delete(HOLDS_URLS.byId(made.id)).expect(404);
        await owner.client.delete(HOLDS_URLS.byId('65f0000000000000000000ff')).expect(404);
        await owner.client.delete(HOLDS_URLS.byId('nope')).expect(404);

        expect(await storedHold(made.id)).toMatchObject({ status: 'active' });
        expect(await remaining(event._id, 'ga')).toBe(98);
    });
});
