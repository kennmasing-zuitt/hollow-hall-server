import { describe, expect, it } from 'vitest';
import { HOLDS_URLS } from '../rest/v1/paths.js';
import {
    createdHold,
    holdBuyer,
    holdCount,
    insertHoldEvent,
    postHold,
    remaining,
    single,
    storedHold,
} from './holdRoutes.helpers.js';

describe('CSRF on the hold routes', () => {
    it.each([
        ['no token', undefined],
        ['a stale token', 'not-the-token-of-this-session'],
    ])('answers 403 to POST, PUT and DELETE with %s and writes nothing', async (_name, token) => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();
        const made = await createdHold(client, single(event, 'ga', 2));
        const good = client.token;

        client.token = token;
        await postHold(client, single(event, 'ga', 1)).expect(403);
        await client
            .put(HOLDS_URLS.byId(made.id))
            .send({ lines: [{ tierId: 'ga', qty: 3 }] })
            .expect(403);
        await client.delete(HOLDS_URLS.byId(made.id)).expect(403);
        client.token = good;

        expect(await holdCount()).toBe(1);
        expect(await storedHold(made.id)).toMatchObject({ status: 'active', qty: 2 });
        expect(await remaining(event._id, 'ga')).toBe(98);
    });

    it('does not need a token to read a hold', async () => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();
        const made = await createdHold(client, single(event, 'ga', 1));
        client.token = undefined;
        await client.get(HOLDS_URLS.byId(made.id)).expect(200);
    });
});
