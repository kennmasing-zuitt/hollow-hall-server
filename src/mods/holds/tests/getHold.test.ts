import { afterEach, describe, expect, it } from 'vitest';
import { useFakeClock, type FakeClock } from '../../../tests/fixtures/index.js';
import { HOLDS_URLS } from '../rest/v1/paths.js';
import {
    app,
    createdHold,
    holdBuyer,
    holdOfBody,
    insertHoldEvent,
    single,
    withLines,
} from './holdRoutes.helpers.js';
import { sessionClient } from '../../../tests/sessionClient.js';

let clock: FakeClock | undefined;
afterEach(() => {
    clock?.restore();
    clock = undefined;
});

describe('GET /holds/:id', () => {
    it('answers 200 { hold } to the owner with event, purchaser, summary lines, serverNow and expiresAt', async () => {
        const event = await insertHoldEvent();
        const { client } = await holdBuyer({ firstName: 'Ana', lastName: 'Reyes' });
        const made = await createdHold(
            client,
            withLines(event, [
                { tierId: 'ga', qty: 2 },
                { tierId: 'vip', qty: 1 },
            ]),
        );

        const res = await client.get(HOLDS_URLS.byId(made.id)).expect(200);
        const hold = holdOfBody(res);

        expect(Object.keys(res.body as object)).toEqual(['hold']);
        expect(hold).toMatchObject({
            id: made.id,
            status: 'active',
            expiresAt: made.expiresAt,
            holdMinutes: 30,
            qty: 3,
            total: 7500,
            purchaser: { name: 'Ana Reyes' },
            tierId: 'ga',
            lines: [
                { label: '2 × General Admission', amount: 3000 },
                { label: '1 × VIP', amount: 4500 },
                { label: 'Delivery · e-ticket', amount: 0 },
            ],
        });
        expect(new Date(hold.serverNow).toISOString()).toBe(hold.serverNow);
        expect(hold.event).toMatchObject({ id: String(event._id), acts: ['The Hollows'] });
        expect(typeof (hold.event as { doorsAt: unknown }).doorsAt).toBe('string');
        expect(Object.keys(hold)).toEqual(
            expect.not.arrayContaining(['userId', 'idempotencyKey', 'totalCentavos']),
        );
        expect(JSON.stringify(res.body)).not.toMatch(/userId|idempotencyKey|_id/);
    });

    it('reports an overdue active hold as expired (server clock)', async () => {
        clock = useFakeClock();
        const event = await insertHoldEvent();
        const { client } = await holdBuyer();
        const made = await createdHold(client, single(event, 'ga', 1));

        clock.advance(19);
        expect(holdOfBody(await client.get(HOLDS_URLS.byId(made.id)).expect(200)).status).toBe(
            'active',
        );
        clock.advance(2);
        expect(holdOfBody(await client.get(HOLDS_URLS.byId(made.id)).expect(200)).status).toBe(
            'expired',
        );
    });

    it('answers 404 for another user with the same body as a missing hold', async () => {
        const event = await insertHoldEvent();
        const owner = await holdBuyer();
        const other = await holdBuyer();
        const made = await createdHold(owner.client, single(event, 'ga', 1));

        const foreign = await other.client.get(HOLDS_URLS.byId(made.id)).expect(404);
        const missing = await other.client
            .get(HOLDS_URLS.byId('65f0000000000000000000ff'))
            .expect(404);
        expect(foreign.body).toEqual({ message: 'Hold not found.' });
        expect(foreign.body).toEqual(missing.body);
    });

    it('answers 404 for an id that is not an id', async () => {
        const { client } = await holdBuyer();
        const res = await client.get(HOLDS_URLS.byId('not-an-id')).expect(404);
        expect(res.body).toEqual({ message: 'Hold not found.' });
    });

    it('answers 401 without a session, on every method', async () => {
        const id = '65f0000000000000000000ff';
        const anon = sessionClient(app);
        await anon.csrf();
        await anon.get(HOLDS_URLS.byId(id)).expect(401);
        await anon
            .put(HOLDS_URLS.byId(id))
            .send({ lines: [{ tierId: 'ga', qty: 1 }] })
            .expect(401);
        await anon.delete(HOLDS_URLS.byId(id)).expect(401);
        await anon.post(HOLDS_URLS.create).send({ eventId: id, tierId: 'ga', qty: 1 }).expect(401);
    });
});
