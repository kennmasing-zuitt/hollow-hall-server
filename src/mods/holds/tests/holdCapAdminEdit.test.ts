import { afterEach, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import {
    buildEvent,
    buildTier,
    useFakeClock,
    type FakeClock,
} from '../../../tests/fixtures/index.js';
import type { SessionClient } from '../../../tests/sessionClient.js';
import { adminClient, ADMIN_EVENTS_URLS, createDraft } from '../../events/tests/admin.helpers.js';
import {
    CARD,
    paymentDocs,
    startPay,
    usePaymentKit,
} from '../../payments/tests/payments.helpers.js';
import { holdsService } from '../service/index.js';
import { HOLDS_URLS } from '../rest/v1/paths.js';
import {
    createdHold,
    expectConserved,
    holdBuyer,
    remaining,
    single,
    storedHold,
    vipTier,
} from './holdRoutes.helpers.js';

usePaymentKit();
let clock: FakeClock | undefined;
afterEach(() => {
    clock?.restore();
    clock = undefined;
});

const MIN = 60_000;
const at = (minutes: number): Date => new Date(Date.now() + minutes * MIN);
const expiresOf = async (id: string): Promise<number> =>
    ((await storedHold(id))?.expiresAt as Date).getTime();

async function insertEvent(
    startsInMinutes: number,
    tiers: ReturnType<typeof buildTier>[],
): Promise<ReturnType<typeof buildEvent>> {
    const event = buildEvent({ startsAt: at(startsInMinutes), tiers });
    await mongoose.connection.collection('events').insertOne({ ...event });
    return event;
}

const gaInput = (salesEndAt: Date): Record<string, unknown> => ({
    id: 'ga',
    name: 'General admission',
    type: 'ga',
    price: 1500,
    quantity: 100,
    salesEndAt: salesEndAt.toISOString(),
});

const patchEvent = (admin: SessionClient, id: unknown, body: Record<string, unknown>) =>
    admin.patch(ADMIN_EVENTS_URLS.byId(String(id))).send(body);

// EBS-105 review round 1, D-1: a hold never lasts past the live cap, also when the admin moves the
// sales close or the start earlier after the hold was made.
describe('an admin edit that moves a close or the start earlier cuts the active holds (EBS-105)', () => {
    it('lowers expiresAt to the new sales close, refuses payment after it, and returns the stock once', async () => {
        clock = useFakeClock();
        const event = await insertEvent(2 * 60, [buildTier()]);
        const admin = await adminClient();
        const buyer = await holdBuyer();
        const hold = await createdHold(buyer.client, single(event, 'ga', 3));
        expect(await expiresOf(hold.id)).toBe(at(20).getTime());

        await patchEvent(admin, event._id, { tiers: [gaInput(at(3))] }).expect(200);

        expect(await expiresOf(hold.id)).toBe(at(3).getTime());
        const read = await buyer.client.get(HOLDS_URLS.byId(hold.id)).expect(200);
        expect(new Date((read.body as { hold: { expiresAt: string } }).hold.expiresAt)).toEqual(
            at(3),
        );
        clock.advance(3);
        await startPay(buyer.client, hold.id, CARD).expect(410);
        expect(await paymentDocs()).toHaveLength(0);

        const first = await holdsService.expireOverdue({ now: clock.now() });
        const second = await holdsService.expireOverdue({ now: clock.now() });
        expect([first.expired, second.expired]).toEqual([1, 0]);
        expect(await remaining(event._id, 'ga')).toBe(100);
        expect((await storedHold(hold.id))?.status).toBe('expired');
        await expectConserved(event._id);
    });

    it('lowers expiresAt to the new event start, and payment after the new start is 410', async () => {
        clock = useFakeClock();
        const event = await insertEvent(2 * 60, [buildTier()]);
        const admin = await adminClient();
        const buyer = await holdBuyer();
        const hold = await createdHold(buyer.client, single(event, 'ga', 2));

        await patchEvent(admin, event._id, { startsAt: at(8).toISOString() }).expect(200);

        expect(await expiresOf(hold.id)).toBe(at(8).getTime());
        clock.advance(8);
        await startPay(buyer.client, hold.id, CARD).expect(410);
        expect(await paymentDocs()).toHaveLength(0);
        await holdsService.expireOverdue({ now: clock.now() });
        expect(await remaining(event._id, 'ga')).toBe(100);
        await expectConserved(event._id);
    });

    it('lets a hold still pay before the new close', async () => {
        clock = useFakeClock();
        const event = await insertEvent(2 * 60, [buildTier()]);
        const admin = await adminClient();
        const buyer = await holdBuyer();
        const hold = await createdHold(buyer.client, single(event, 'ga', 1));

        await patchEvent(admin, event._id, { tiers: [gaInput(at(10))] }).expect(200);
        clock.advance(5);

        await startPay(buyer.client, hold.id, CARD).expect(201);
        expect(await paymentDocs()).toHaveLength(1);
    });

    it('never raises a deadline, and leaves other tiers, ended holds and other events alone', async () => {
        clock = useFakeClock();
        const event = await insertEvent(2 * 60, [buildTier(), vipTier()]);
        const other = await insertEvent(2 * 60, [buildTier()]);
        const admin = await adminClient();
        const buyer = await holdBuyer();
        const ga = await createdHold(buyer.client, single(event, 'ga', 1));
        const vip = await createdHold(buyer.client, single(event, 'vip', 1));
        const released = await createdHold(buyer.client, single(event, 'ga', 1));
        await buyer.client.delete(HOLDS_URLS.byId(released.id)).expect(204);
        const elsewhere = await createdHold(buyer.client, single(other, 'ga', 1));

        // GA closes in 3 minutes: only the active GA hold is cut
        const vipInput = { id: 'vip', name: 'VIP', type: 'vip', price: 4500, quantity: 50 };
        await patchEvent(admin, event._id, { tiers: [gaInput(at(3)), vipInput] }).expect(200);

        expect(await expiresOf(ga.id)).toBe(at(3).getTime());
        expect(await expiresOf(vip.id)).toBe(at(30).getTime());
        expect((await storedHold(released.id))?.status).toBe('released');
        expect(await expiresOf(released.id)).toBe(at(20).getTime());
        expect(await expiresOf(elsewhere.id)).toBe(at(20).getTime());

        // The close moves later: nothing is raised
        await patchEvent(admin, event._id, { tiers: [gaInput(at(60)), vipInput] }).expect(200);
        expect(await expiresOf(ga.id)).toBe(at(3).getTime());
    });

    it('does not end the cut hold: only expiresAt is lowered (status, holdMinutes, endedAt stay)', async () => {
        clock = useFakeClock();
        const event = await insertEvent(2 * 60, [buildTier()]);
        const admin = await adminClient();
        const buyer = await holdBuyer();
        const hold = await createdHold(buyer.client, single(event, 'ga', 1));

        await patchEvent(admin, event._id, { tiers: [gaInput(at(3))] }).expect(200);

        const stored = await storedHold(hold.id);
        expect(stored?.status).toBe('active');
        expect(stored?.holdMinutes).toBe(20);
        expect(stored?.endedAt).toBeUndefined();
    });

    it('still saves a draft that has no start yet (a draft has no holds)', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin);

        await patchEvent(admin, draft.id, { tiers: [gaInput(at(60))] }).expect(200);
    });
});
