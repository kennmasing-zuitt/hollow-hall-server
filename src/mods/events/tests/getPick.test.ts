import mongoose from 'mongoose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { atManila, useFakeClock, type FakeClock } from '../../../tests/fixtures/index.js';
import { EVENTS_URLS } from '../rest/v1/paths.js';
import { get, insertListed } from './events.helpers.js';

let clock: FakeClock;
beforeEach(() => {
    clock = useFakeClock('2026-12-06T10:00');
});
afterEach(() => clock.restore());

const pick = async (): Promise<{ id: string; title: string; pick: boolean } | null> =>
    ((await get(EVENTS_URLS.pick).expect(200)).body as { event: never }).event;

describe('GET /events/pick', () => {
    it('is { event: null } when nothing is picked', async () => {
        await insertListed('Plain');
        expect(await pick()).toBeNull();
    });

    it('returns the picked, listed, upcoming, published event', async () => {
        await insertListed('Plain');
        const chosen = await insertListed('Chosen', { pick: true });

        expect(await pick()).toMatchObject({ id: String(chosen._id), title: 'Chosen', pick: true });
    });

    it.each([
        ['unlisted', { visibility: 'unlisted' as const }],
        ['cancelled', { status: 'cancelled' as const }],
        ['a draft', { status: 'draft' as const }],
        ['already started', { startsAt: atManila('2026-12-06T09:00') }],
    ])('is null when the picked event is %s', async (_label, overrides) => {
        await insertListed('Chosen', { pick: true, ...overrides });
        expect(await pick()).toBeNull();
    });

    it('the unique partial index refuses a second pick:true, and allows many pick:false', async () => {
        await insertListed('One', { pick: true });
        await insertListed('Two');
        await insertListed('Three');

        await expect(insertListed('Rival', { pick: true })).rejects.toMatchObject({ code: 11000 });
        expect(await mongoose.connection.collection('events').countDocuments()).toBe(3);
    });
});
